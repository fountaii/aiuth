import type { KitConfig } from "../config";
import { GatewayError } from "../errors";
import type { Cli } from "../sandbox/cli";
import type { CliLogin } from "../sandbox/cli-login";
import { codexChat, codexIdentity, codexModels } from "../sandbox/codex-chat";
import type { SandboxDriver } from "../sandbox/types";
import { type Provider, RefreshError } from "./types";

const FAR = new Date("2100-01-01");

/**
 * The person signs in with `codex login` in a Docker sandbox. Codex keeps and renews its
 * credentials there; the OIDC id_token and `account/read` provide the person's real identity.
 */
export function codexProvider(
  config: KitConfig,
  driver: SandboxDriver,
  cli: Cli,
  login: CliLogin,
): Provider {
  return {
    id: "codex",
    async start({ state, userId, flowHash, ephemeralOnCancel }) {
      const step = await login.start(
        userId,
        "codex",
        `${config.publicUrl}/providers/codex/callback?${new URLSearchParams({ state, code: "cli" })}`,
        flowHash
          ? { callerKey: flowHash, ephemeralOnCancel: ephemeralOnCancel ?? true }
          : undefined,
      );
      return {
        url: step.url,
        step,
        secrets: { verifier: "", nonce: "", expectedSubject: userId },
      };
    },
    async finish({ params, secrets }) {
      const stagingId = secrets.expectedSubject as string;
      const key = cli.keyOf(stagingId, "codex");
      const release = await cli.hold(key);
      try {
        if (params.get("code") !== "cli" || !(await cli.signedIn(stagingId, "codex")))
          throw new GatewayError(400, "cli_signed_out", "The Codex sign-in didn't finish.");
        const info = await codexIdentity(driver, key, config.appName);
        const email = info.email?.trim().toLowerCase();
        return {
          identity: {
            subject: info.userId ?? email ?? stagingId,
            label: email ?? info.name ?? "Codex account",
            email,
            name: info.name,
            username: info.username,
            plan: info.plan,
          },
          tokens: { accessToken: key, expiresAt: FAR, scopes: [] },
          planEnabled: true,
        };
      } finally {
        release();
      }
    },
    refresh: async () => {
      throw new RefreshError(false, "signed out");
    },
    revoke: async () => false,
    async models({ token }) {
      const release = await cli.hold(token);
      try {
        return await codexModels(driver, token, config.appName);
      } finally {
        release();
      }
    },
    async chat({ token }, request, signal) {
      async function* events() {
        const release = await cli.hold(token);
        try {
          yield* codexChat(driver, token, config.appName, request, signal);
        } finally {
          release();
        }
      }
      return { kind: "events", events: events() };
    },
  };
}
