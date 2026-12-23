import { ProviderAccount, type ProviderAccountRecord } from "@oauth/db/models/kit.model";

import { reconnectError } from "./errors";
import { type Access, type Provider, RefreshError, type TokenSet } from "./providers/types";
import type { Vault } from "./vault";

const REFRESH_MARGIN_MS = 10 * 60_000;
const LOCK_MS = 30_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function sealTokens(vault: Vault, id: string, tokens: TokenSet) {
  const seal = (value: string | undefined, field: string) =>
    value === undefined ? undefined : vault.seal(value, `${id}:${field}`);
  return {
    accessToken: seal(tokens.accessToken, "access"),
    // A provider may keep the earlier refresh or ID token: only replace what came back.
    ...(tokens.refreshToken ? { refreshToken: seal(tokens.refreshToken, "refresh") } : {}),
    ...(tokens.idToken ? { idToken: seal(tokens.idToken, "id") } : {}),
    expiresAt: tokens.expiresAt,
    scopes: tokens.scopes,
  };
}

/**
 * Returns a valid access token, refreshing it when needed. Refresh tokens rotate, and sending a
 * used one again can end the person's connection. So there's one refresh at a time per account
 * across replicas, and the account is on hold while the outcome is unknown.
 */
export function createTokenSource(vault: Vault, providers: Record<string, Provider>) {
  const open = (account: ProviderAccountRecord): Access => ({
    token: vault.open(account.accessToken as string, `${account._id}:access`),
    externalClientId: account.externalClientId ?? undefined,
  });
  const fresh = (account: ProviderAccountRecord) =>
    account.expiresAt && account.expiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS;

  return async function access(id: string, rejectedToken?: string): Promise<Access> {
    const usable = (account: ProviderAccountRecord | null): Access | undefined => {
      if (!account || account.status !== "active" || !account.accessToken) throw reconnectError();
      if (!fresh(account)) return undefined;
      const current = open(account);
      return current.token === rejectedToken ? undefined : current;
    };

    const ready = usable(await ProviderAccount.findById(id).lean());
    if (ready) return ready;

    for (let waited = 0; waited < LOCK_MS + 5000; waited += 250) {
      const now = new Date();
      const locked = await ProviderAccount.findOneAndUpdate(
        { _id: id, $or: [{ lockUntil: null }, { lockUntil: { $lt: now } }] },
        { lockUntil: new Date(now.getTime() + LOCK_MS) },
        { returnDocument: "after" },
      ).lean();
      if (!locked) {
        await sleep(250);
        const other = usable(await ProviderAccount.findById(id).lean());
        if (other) return other;
        continue;
      }
      try {
        const done = usable(locked);
        if (done) return done;
        const provider = providers[locked.provider];
        if (!provider || !locked.refreshToken || locked.onHold) {
          await ProviderAccount.updateOne({ _id: id }, { status: "reconnect" });
          throw reconnectError();
        }
        const refreshToken = vault.open(locked.refreshToken, `${id}:refresh`);
        await ProviderAccount.updateOne({ _id: id }, { onHold: true });
        let tokens: TokenSet;
        try {
          tokens = await provider.refresh({
            refreshToken,
            externalClientId: locked.externalClientId ?? undefined,
          });
        } catch (error) {
          if (error instanceof RefreshError && error.reusable) {
            await ProviderAccount.updateOne({ _id: id }, { onHold: false });
            // Still valid for a few minutes: a failed early refresh shouldn't stop the person.
            const early = locked.expiresAt && locked.expiresAt.getTime() - Date.now() > 30_000;
            if (early && !rejectedToken) return open(locked);
            throw error;
          }
          await ProviderAccount.updateOne({ _id: id }, { status: "reconnect" });
          throw reconnectError();
        }
        if (tokens.scopes.length === 0) tokens.scopes = locked.scopes;
        await ProviderAccount.updateOne(
          { _id: id },
          { ...sealTokens(vault, id, tokens), onHold: false },
        );
        return { token: tokens.accessToken, externalClientId: locked.externalClientId ?? undefined };
      } finally {
        await ProviderAccount.updateOne({ _id: id }, { $unset: { lockUntil: 1 } });
      }
    }
    throw new Error("Timed out waiting for a token refresh");
  };
}
