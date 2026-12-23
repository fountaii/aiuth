import { createHash, createHmac } from "node:crypto";

import {
  App,
  type AppRecord,
  Attempt,
  Code,
  Grant,
  type GrantRecord,
  ProviderAccount,
  type ProviderAccountRecord,
} from "@oauth/db/models/kit.model";

import { createTokenSource, sealTokens } from "./accounts";
import { DEFAULT_PROVIDERS, isProviderId, PROVIDER_IDS, providerInfo } from "./catalog";
import { type ChatEvent, type ChatRequest, parseChatRequest, toChunks, toCompletion } from "./chat";
import type { KitConfig } from "./config";
import { GatewayError, reconnectError } from "./errors";
import { agentProvider } from "./providers/agent";
import { claudeCodeProvider } from "./providers/claude-code";
import { codexProvider } from "./providers/codex";
import { type Provider, type ProviderId, RefreshError, type StartStep } from "./providers/types";
import { createAgentSignIn } from "./sandbox/agent-sign-in";
import { AGENTS, isAgent } from "./sandbox/agents";
import { CLI_HOSTS, type CliTool, createCli } from "./sandbox/cli";
import { type CliLoginStatus, createCliLogin } from "./sandbox/cli-login";
import { dockerDriver } from "./sandbox/docker";
import { sbxDriver } from "./sandbox/sbx";
import type { SandboxDriver } from "./sandbox/types";
import { createVault, randomToken, safeEqual, sha256 } from "./vault";

export type { KitConfig } from "./config";
export { GatewayError } from "./errors";
export type { ProviderId, StartStep } from "./providers/types";
export type { CliTool, Terminal } from "./sandbox/cli";
export type { CliLoginMode, CliLoginStatus, CliLoginStep } from "./sandbox/cli-login";

const GRANT_DAYS = 90;
const CODE_MINUTES = 5;
const LINK_MINUTES = 10;
const ATTEMPT_MINUTES = 15;
/** Owner of the apps that belong to the installation itself, such as the console's own sign-in. */
const SYSTEM = "system";
const PAUSED_CACHE_MS = 30_000;
/** The ones whose email is a proof of who the person is. Others may show one that nobody checked. */
const EMAIL_IS_PROOF = new Set<string>(DEFAULT_PROVIDERS);

export type Credentials = {
  authorization: string | null;
  connection?: string | null;
  provider?: string | null;
};

/** Only `clientId` is required. `linkToken`, from `createLinkToken`, adds a provider to someone who already signed in. */
export type AuthorizeParams = {
  clientId: string;
  redirectUri?: string;
  state?: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  linkToken?: string;
  /** Refused. Anyone can edit this address, so it can't say which user is signing in. */
  connectionId?: string;
};

export type UserProfile = {
  id: string;
  provider_user_id: string;
  email: string | null;
  /** False when the provider doesn't prove whose email it is. Don't match accounts by it then. */
  email_verified: boolean;
  name: string;
  username: string | null;
  plan: string | null;
  provider: ProviderId;
};

const toUserProfile = (connectionId: string, account: ProviderAccountRecord): UserProfile => ({
  id: connectionId,
  provider_user_id: account.subject,
  email: account.email ?? null,
  email_verified: Boolean(account.email) && EMAIL_IS_PROOF.has(account.provider),
  name: account.name ?? account.username ?? account.label,
  username: account.username ?? null,
  plan: account.plan ?? null,
  provider: account.provider as ProviderId,
});

export function createKit(
  config: KitConfig,
  overrides: { providers?: Partial<Record<ProviderId, Provider>>; sandbox?: SandboxDriver } = {},
) {
  const vault = createVault(config.vaultKey);

  // ---------------------------------------------------------------- sandboxes
  const agents = [...new Set(config.extraProviders ?? [])].filter(isAgent);
  const sandbox: SandboxDriver | undefined =
    overrides.sandbox ??
    (config.sandbox.driver === "docker"
      ? dockerDriver({
          image: config.sandbox.image,
          prefix: config.sandbox.prefix,
          allow: [...new Set([...CLI_HOSTS, ...agents.flatMap((id) => AGENTS[id].hosts)])].map((host) => `${host}:443`),
        })
      : config.sandbox.driver === "sbx"
        ? sbxDriver()
        : undefined);
  const cli =
    sandbox?.name === "docker" ? createCli(sandbox, config.sandbox.idleMinutes) : undefined;
  const cliLogin = sandbox && cli ? createCliLogin(sandbox, cli, config.publicUrl) : undefined;
  const agentSignIn = sandbox && cli ? createAgentSignIn(sandbox, cli) : undefined;

  const providers: Partial<Record<ProviderId, Provider>> = {
    ...(sandbox && cli && cliLogin && agentSignIn
      ? {
          claude: claudeCodeProvider(config, sandbox, cli, cliLogin),
          codex: codexProvider(config, sandbox, cli, cliLogin),
          ...Object.fromEntries(agents.map((id) => [id, agentProvider(id, config, sandbox, cli, agentSignIn)])),
        }
      : {}),
    ...overrides.providers,
  };
  const provider = (id: string) => {
    const found = providers[id as ProviderId];
    if (!found) throw new GatewayError(404, "unknown_provider", "This provider isn't available.");
    return found;
  };
  const access = createTokenSource(vault, providers as Record<string, Provider>);

  /** Runs a call to the provider and, if the token was refused, marks it for reconnection. */
  async function withAccess<T>(
    accountId: string,
    call: (access: { token: string }) => Promise<T>,
  ): Promise<T> {
    try {
      const first = await access(accountId);
      try {
        return await call(first);
      } catch (error) {
        if (!(error instanceof GatewayError) || error.status !== 401) throw error;
        return await call(await access(accountId, first.token));
      }
    } catch (error) {
      if (error instanceof RefreshError)
        throw new GatewayError(503, "provider_unavailable", "The provider couldn't renew access right now.");
      if (error instanceof GatewayError && error.status === 401) throw reconnectError();
      throw error;
    }
  }

  // Maps `${appId}:${connectionId}` -> (modelId -> providerId) from recent /v1/models calls.
  const modelOwners = new Map<string, Map<string, string>>();

  // ---------------------------------------------------------------- apps
  function checkRedirectUri(value: string) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new GatewayError(400, "invalid_redirect_uri", "The redirect address isn't a URL.");
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.hash)
      throw new GatewayError(400, "invalid_redirect_uri", "Use HTTPS, or HTTP only on localhost.");
    return value;
  }

  function checkProviders(list?: string[]): ProviderId[] {
    if (!list?.length) return [];
    const seen = new Set<ProviderId>();
    for (const item of list) {
      if (!isProviderId(item)) throw new GatewayError(400, "invalid_provider", `Unknown provider: ${item}.`);
      if (!providers[item])
        throw new GatewayError(400, "invalid_provider", `${providerInfo(item).name} isn't turned on in this installation.`);
      seen.add(item);
    }
    return [...seen];
  }

  /** An app that didn't choose, or whose choices are all turned off now, offers Claude and Codex. */
  function appProviders(app: Pick<AppRecord, "providers">): ProviderId[] {
    const enabled = PROVIDER_IDS.filter((id) => providers[id]);
    const chosen = enabled.filter((id) => app.providers?.includes(id));
    return chosen.length ? chosen : enabled.filter((id) => !isAgent(id));
  }

  // ---------------------------------------------------------------- plan limits
  const limitsOf = async (ownerId: string) =>
    ownerId === SYSTEM ? undefined : config.limits?.(ownerId);

  /** Apps, and people with a valid grant. Someone who uses two apps counts in each one. */
  async function usage(ownerId: string) {
    const appIds = (await App.find({ ownerId }).select({ _id: 1 }).lean()).map((app) => String(app._id));
    const connections = await Grant.distinct("connectionId", {
      appId: { $in: appIds },
      expiresAt: { $gt: new Date() },
    });
    return { apps: appIds.length, users: connections.length };
  }

  const isConnected = async (appId: string, connectionId: string) =>
    Boolean(await Grant.exists({ appId, connectionId, expiresAt: { $gt: new Date() } }));

  const userLimitError = () =>
    new GatewayError(
      402,
      "user_limit_reached",
      "This app has reached the number of users its plan allows.",
    );

  type Paused = { apps: Set<string>; connections: Set<string>; until: number };
  const pausedByOwner = new Map<string, Paused>();

  /** After a downgrade the oldest apps and people keep working, up to the limit of the plan. */
  async function pausedOf(ownerId: string): Promise<Paused> {
    const cached = pausedByOwner.get(ownerId);
    if (cached && cached.until > Date.now()) return cached;
    const paused: Paused = {
      apps: new Set(),
      connections: new Set(),
      until: Date.now() + PAUSED_CACHE_MS,
    };
    const limits = await limitsOf(ownerId);
    if (limits) {
      const appIds = (await App.find({ ownerId }).sort({ _id: 1 }).select({ _id: 1 }).lean()).map(
        (app) => String(app._id),
      );
      for (const id of appIds.slice(limits.apps)) paused.apps.add(id);
      const connections = await Grant.distinct("connectionId", {
        appId: { $in: appIds.slice(0, limits.apps) },
        expiresAt: { $gt: new Date() },
      });
      if (connections.length > limits.users) {
        // Grants are replaced on every sign-in. The provider account keeps its first date.
        const accounts = await ProviderAccount.find({ userId: { $in: connections } })
          .sort({ createdAt: 1, _id: 1 })
          .select({ userId: 1 })
          .lean();
        const oldestFirst = [...new Set(accounts.map((account) => account.userId))];
        for (const id of oldestFirst.slice(limits.users)) paused.connections.add(id);
      }
    }
    pausedByOwner.set(ownerId, paused);
    return paused;
  }

  const appPausedError = () =>
    new GatewayError(402, "app_paused", "This app is paused because its owner is over their plan's limit.");

  /**
   * An app of the installation itself. Its credentials are derived from the vault key, so every
   * replica has the same ones and none are stored.
   */
  async function ensureSystemApp(
    key: string,
    input: { name: string; redirectUri: string; provider: ProviderId },
  ) {
    const clientId = `app_system_${key}`;
    const clientSecret = `sec_${createHmac("sha256", config.vaultKey).update(clientId).digest("base64url")}`;
    await App.updateOne(
      { clientId },
      {
        $set: {
          secretHash: sha256(clientSecret),
          name: input.name,
          redirectUris: [input.redirectUri],
          providers: [input.provider],
          ownerId: SYSTEM,
        },
      },
      { upsert: true },
    );
    return { clientId, clientSecret };
  }

  async function createApp(
    ownerId: string,
    input: { name: string; redirectUris: string[]; providers?: string[] },
  ) {
    const clientId = `app_${randomToken(12)}`;
    const clientSecret = `sec_${randomToken(32)}`;
    const app = await App.create({
      clientId,
      secretHash: sha256(clientSecret),
      name: input.name,
      redirectUris: input.redirectUris.map(checkRedirectUri),
      providers: checkProviders(input.providers),
      ownerId,
    });
    // Counted after saving, so two requests at the same time can't both take the last place.
    const limits = await limitsOf(ownerId);
    if (limits && (await App.countDocuments({ ownerId })) > limits.apps) {
      await App.deleteOne({ _id: app._id });
      throw new GatewayError(
        402,
        "app_limit_reached",
        `Your plan includes ${limits.apps} ${limits.apps === 1 ? "app" : "apps"}. Upgrade to add more.`,
      );
    }
    return { id: String(app._id), clientId, clientSecret };
  }

  async function updateApp(
    ownerId: string,
    id: string,
    input: { name?: string; redirectUris?: string[]; providers?: string[] },
  ) {
    const patch: Record<string, unknown> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.redirectUris !== undefined) patch.redirectUris = input.redirectUris.map(checkRedirectUri);
    if (input.providers !== undefined) patch.providers = checkProviders(input.providers);
    const app = await App.findOneAndUpdate(
      { _id: id, ownerId },
      { $set: patch },
      { returnDocument: "after" },
    ).lean();
    if (!app) throw new GatewayError(404, "not_found", "App not found.");
    return app;
  }

  /** The old secret stops working at once. Connected users stay connected. */
  async function rotateSecret(ownerId: string, id: string) {
    const clientSecret = `sec_${randomToken(32)}`;
    const app = await App.findOneAndUpdate(
      { _id: id, ownerId },
      { $set: { secretHash: sha256(clientSecret) } },
      { returnDocument: "after" },
    ).lean();
    if (!app) throw new GatewayError(404, "not_found", "App not found.");
    return { id: String(app._id), clientId: app.clientId, clientSecret };
  }

  async function dropGrants(filter: Record<string, unknown>) {
    const grants = await Grant.find(filter).lean();
    if (grants.length === 0) return 0;
    await Grant.deleteMany({ _id: { $in: grants.map((grant) => grant._id) } });

    const accountIds = [...new Set(grants.map((grant) => grant.providerAccountId))];
    const stillReferenced = new Set(
      (await Grant.find({ providerAccountId: { $in: accountIds } }).select({ providerAccountId: 1 }).lean()).map(
        (grant) => grant.providerAccountId,
      ),
    );
    const orphanIds = accountIds.filter((id) => !stillReferenced.has(id));
    if (orphanIds.length === 0) return grants.length;

    const removedAccounts = await ProviderAccount.find({ _id: { $in: orphanIds } }).lean();
    if (removedAccounts.length === 0) return grants.length;
    await ProviderAccount.deleteMany({ _id: { $in: removedAccounts.map((account) => account._id) } });

    await Promise.all(
      removedAccounts.map(async ({ provider: id, userId }) => {
        if (isAgent(id))
          await cli?.removeAgent(userId, id).catch((error) => console.error(`${id} removal failed`, error));
      }),
    );

    const toolsByConnection = new Map<string, Set<CliTool>>();
    for (const account of removedAccounts) {
      if (account.provider === "claude" || account.provider === "codex") {
        const set = toolsByConnection.get(account.userId) ?? new Set<CliTool>();
        set.add(account.provider);
        toolsByConnection.set(account.userId, set);
      }
    }

    // Keep the shared Docker container alive if another CLI is still connected on it;
    // destroy the container once the last CLI on that connection is revoked.
    await Promise.all(
      [...toolsByConnection.entries()].map(async ([connectionId, tools]) => {
        const remaining = await ProviderAccount.exists({
          userId: connectionId,
          provider: { $in: [...DEFAULT_PROVIDERS] },
        });
        if (!remaining) {
          await cli
            ?.destroy(connectionId)
            .catch((error) => console.error("cli destroy failed", error));
          return;
        }
        for (const tool of tools)
          await cli
            ?.logout(connectionId, tool)
            .catch((error) => console.error("cli logout failed", error));
      }),
    );
    return grants.length;
  }

  async function removeApp(ownerId: string, id: string) {
    const app = await App.findOneAndDelete({ _id: id, ownerId }).lean();
    if (!app) throw new GatewayError(404, "not_found", "App not found.");
    await Code.deleteMany({ appId: id });
    await dropGrants({ appId: id });
  }

  async function authenticateApp(clientId: string, clientSecret: string): Promise<AppRecord> {
    const app = await App.findOne({ clientId: String(clientId) }).lean();
    if (!app || !safeEqual(app.secretHash, sha256(String(clientSecret))))
      throw new GatewayError(401, "invalid_client", "Incorrect client_id or client_secret.");
    return app;
  }

  // ---------------------------------------------------------------- authorization
  /**
   * Lets an app's server add a provider to one of its users. Whoever completes a sign-in with this
   * token becomes that user, so it takes the client secret and expires fast.
   */
  async function createLinkToken(clientId: string, clientSecret: string, connectionId: string) {
    const appId = String((await authenticateApp(clientId, clientSecret))._id);
    if (!(await isConnected(appId, connectionId)))
      throw new GatewayError(400, "invalid_connection", "This connection doesn't belong to this app.");
    const payload = { connectionId, expiresAt: Date.now() + LINK_MINUTES * 60_000 };
    return {
      link_token: vault.seal(JSON.stringify(payload), `link:${appId}`),
      expires_in: LINK_MINUTES * 60,
    };
  }

  function openLinkToken(appId: string, token: string): string {
    try {
      const { connectionId, expiresAt } = JSON.parse(vault.open(token, `link:${appId}`));
      if (typeof connectionId === "string" && expiresAt > Date.now()) return connectionId;
    } catch {
      // Not a token of ours, or one made for another app.
    }
    throw new GatewayError(400, "invalid_link", "This link expired. Go back to the app and try again.");
  }

  /** Never redirect to an address that this function hasn't accepted. */
  async function checkAuthorize(params: AuthorizeParams) {
    const app = await App.findOne({ clientId: params.clientId }).lean();
    if (!app) throw new GatewayError(400, "invalid_client", "This app isn't registered.");
    const redirectUri = params.redirectUri || app.redirectUris[0];
    if (!redirectUri || !app.redirectUris.includes(redirectUri))
      throw new GatewayError(400, "invalid_redirect_uri", "The redirect address doesn't match.");
    if (
      (params.codeChallenge || params.codeChallengeMethod) &&
      (params.codeChallengeMethod !== "S256" || !/^[\w-]{43}$/.test(params.codeChallenge ?? ""))
    )
      throw new GatewayError(400, "invalid_request", "PKCE must use S256 for this request.");

    const appId = String(app._id);
    let connectedProviders: ProviderId[] = [];
    if (params.connectionId)
      throw new GatewayError(
        400,
        "link_token_required",
        "connection_id isn't accepted here. Get a link_token from POST /oauth/link and send that.",
      );
    const connectionId = params.linkToken ? openLinkToken(appId, params.linkToken) : undefined;
    if (connectionId) {
      const grants = await Grant.find({
        appId,
        connectionId,
        expiresAt: { $gt: new Date() },
      })
        .select({ provider: 1 })
        .lean();
      if (grants.length === 0)
        throw new GatewayError(400, "invalid_connection", "This connection doesn't belong to this app.");
      connectedProviders = [...new Set(grants.map((grant) => grant.provider as ProviderId))];
    }
    return { app, redirectUri, providers: appProviders(app), connectedProviders, connectionId };
  }

  const back = (redirectUri: string, state: string | undefined, extra: Record<string, string>) => {
    const url = new URL(redirectUri);
    for (const [key, value] of Object.entries({ ...extra, ...(state ? { state } : {}) }))
      url.searchParams.set(key, value);
    return url.toString();
  };

  async function deny(params: AuthorizeParams) {
    const { redirectUri } = await checkAuthorize(params);
    return back(redirectUri, params.state, { error: "access_denied" });
  }

  function safeReturn(value: string) {
    const url = new URL(value, config.webUrl);
    if (url.origin !== new URL(config.webUrl).origin)
      throw new GatewayError(400, "invalid_return", "Invalid return address.");
    return url.pathname + url.search;
  }

  /**
   * Public "Sign in with Claude / Codex" flow: no user_id or aiuth account needed.
   * After sign-in, the real identity (email/sub) from the provider derives the canonical
   * connection_id so the same person automatically reuses one Docker container across providers.
   */
  async function startConnect(
    params: AuthorizeParams,
    providerId: string,
    returnTo: string,
  ): Promise<StartStep & { flowToken: string }> {
    const { app, redirectUri, providers: allowed, connectionId } = await checkAuthorize(params);
    if (!allowed.includes(providerId as ProviderId))
      throw new GatewayError(
        400,
        "provider_not_allowed",
        "This provider isn't enabled for this app.",
      );
    if ((await pausedOf(app.ownerId)).apps.has(String(app._id))) throw appPausedError();
    const target = provider(providerId);
    const safeBack = safeReturn(returnTo);
    const appId = String(app._id);
    const fixedConnection = Boolean(connectionId);
    const stagingId = connectionId ?? `stg_${randomToken(16)}`;
    // Another CLI has a sandbox of its own, so what is in the shared one doesn't matter to it.
    const hadAccount = fixedConnection
      ? Boolean(
          await ProviderAccount.exists({
            userId: stagingId,
            provider: isAgent(providerId) ? providerId : { $in: [...DEFAULT_PROVIDERS] },
          }),
        )
      : false;

    const flowToken = randomToken(32);
    const flowHash = sha256(flowToken);
    const state = randomToken();
    const { url, step, secrets } = await target.start({
      state,
      userId: stagingId,
      userName: app.name,
      flowHash,
      ephemeralOnCancel: !hadAccount,
    });
    await Attempt.create({
      state,
      userId: stagingId,
      flowHash,
      provider: target.id,
      secrets: vault.seal(JSON.stringify(secrets), `attempt:${state}`),
      returnTo: safeBack,
      authorize: {
        appId,
        clientId: app.clientId,
        redirectUri,
        state: params.state,
        codeChallenge: params.codeChallenge,
        fixedConnection,
      },
      expiresAt: new Date(Date.now() + ATTEMPT_MINUTES * 60_000),
    });
    return { ...(step ?? { kind: "redirect" as const, url }), flowToken };
  }

  /** Finishes login, identifies the user from the provider, promotes their container and redirects to the app. */
  async function finishConnect(
    flowToken: string | undefined,
    providerId: string,
    params: URLSearchParams,
  ): Promise<{ url: string; clearCookie: boolean }> {
    const state = params.get("state") ?? "";
    const flowHash = flowToken ? sha256(flowToken) : "";
    const attempt =
      flowHash &&
      (await Attempt.findOneAndDelete({
        state,
        flowHash,
        provider: providerId,
        authorize: { $exists: true },
      }).lean());
    if (!attempt || !attempt.authorize || attempt.expiresAt < new Date())
      return { url: `${config.webUrl}/connect?error=attempt_expired`, clearCookie: true };

    const backToConnect = (code?: string) => {
      const url = new URL(attempt.returnTo, config.webUrl);
      url.searchParams.delete("provider");
      if (code) url.searchParams.set("error", code);
      return url.toString();
    };
    const cleanupStaging = async () => {
      if (attempt.authorize?.fixedConnection) {
        const hasAny = await ProviderAccount.exists({
          userId: attempt.userId,
          provider: isAgent(providerId) ? providerId : { $in: [...DEFAULT_PROVIDERS] },
        });
        if (hasAny) return;
      }
      if (isAgent(providerId)) return void (await cli?.removeAgent(attempt.userId, providerId).catch(() => {}));
      await cli?.remove(attempt.userId, providerId as CliTool).catch(() => {});
    };

    if (params.has("error")) {
      await cleanupStaging();
      return {
        url: backToConnect(params.get("error") === "access_denied" ? "access_denied" : "provider_error"),
        clearCookie: true,
      };
    }

    const authorize = attempt.authorize;
    try {
      const secrets = JSON.parse(vault.open(attempt.secrets, `attempt:${state}`));
      const { identity, tokens, planEnabled } = await provider(providerId).finish({ params, secrets });
      if (!planEnabled) {
        await cleanupStaging();
        return { url: backToConnect("plan_not_enabled"), clearCookie: true };
      }

      // Canonical connection ID: derived directly from (appId, provider email/subject) so the
      // same person automatically shares ONE container across Claude & Codex without needing user_id.
      const identityKey =
        (EMAIL_IS_PROOF.has(providerId) && identity.email?.trim().toLowerCase()) ||
        `${providerId}:${identity.subject}`;
      const connectionId = authorize.fixedConnection
        ? attempt.userId
        : `con_${createHash("sha256").update(`${authorize.appId}:${identityKey}`).digest("base64url").slice(0, 32)}`;

      const app = await App.findById(authorize.appId).select({ ownerId: 1 }).lean();
      if (!app) throw new GatewayError(400, "invalid_client", "This app isn't registered.");
      const limits = await limitsOf(app.ownerId);
      if (
        limits &&
        !(await isConnected(authorize.appId, connectionId)) &&
        (await usage(app.ownerId)).users >= limits.users
      )
        throw userLimitError();

      if (cli && attempt.userId !== connectionId) {
        tokens.accessToken = isAgent(providerId)
          ? await cli.promoteAgent(attempt.userId, connectionId, providerId)
          : await cli.promote(attempt.userId, connectionId, providerId as CliTool);
      }

      const account = await ProviderAccount.findOneAndUpdate(
        { userId: connectionId, provider: providerId },
        {
          $set: {
            subject: identity.subject,
            label: identity.label,
            email: identity.email,
            name: identity.name,
            username: identity.username,
            plan: identity.plan,
            status: "active",
            onHold: false,
          },
        },
        { upsert: true, returnDocument: "after" },
      ).lean();
      await ProviderAccount.updateOne(
        { _id: account._id },
        sealTokens(vault, String(account._id), tokens),
      );

      const code = randomToken();
      await Code.create({
        codeHash: sha256(code),
        appId: authorize.appId,
        userId: connectionId,
        providerAccountId: String(account._id),
        redirectUri: authorize.redirectUri,
        challenge: authorize.codeChallenge || undefined,
        expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
      });
      return {
        url: back(authorize.redirectUri, authorize.state ?? undefined, { code }),
        clearCookie: true,
      };
    } catch (error) {
      await cleanupStaging();
      console.error(`${providerId} connect failed:`, error instanceof Error ? error.message : error);
      return {
        url: backToConnect(error instanceof GatewayError ? error.code : "provider_error"),
        clearCookie: true,
      };
    }
  }

  async function exchangeCode(input: {
    code: string;
    codeVerifier?: string;
    redirectUri?: string;
    clientId: string;
    clientSecret: string;
  }) {
    const app = await authenticateApp(input.clientId, input.clientSecret);
    // Deleting first makes the code single-use, even for simultaneous requests.
    const code = await Code.findOneAndDelete({
      codeHash: sha256(input.code),
      appId: String(app._id),
    }).lean();
    if (
      !code ||
      code.expiresAt < new Date() ||
      (input.redirectUri !== undefined && code.redirectUri !== input.redirectUri) ||
      (code.challenge
        ? !safeEqual(code.challenge, sha256(input.codeVerifier ?? ""))
        : input.codeVerifier !== undefined)
    )
      throw new GatewayError(400, "invalid_grant", "The code is invalid, used or expired.");
    const account = await ProviderAccount.findOne({
      _id: code.providerAccountId,
      userId: code.userId,
    }).lean();
    if (!account) throw new GatewayError(400, "invalid_grant", "The account was disconnected.");

    const appId = String(app._id);
    const connectionId = code.userId;
    const returning = await isConnected(appId, connectionId);
    await Grant.deleteMany({ appId, connectionId, provider: account.provider });
    const token = `oat_${randomToken()}`;
    await Grant.create({
      connectionId,
      tokenHash: sha256(token),
      appId,
      userId: connectionId,
      providerAccountId: code.providerAccountId,
      provider: account.provider,
      expiresAt: new Date(Date.now() + GRANT_DAYS * 86_400_000),
    });
    // Checked again here, because several people may have been signing in at the same time.
    const limits = returning ? undefined : await limitsOf(app.ownerId);
    if (limits && (await usage(app.ownerId)).users > limits.users) {
      await dropGrants({ appId, connectionId });
      throw userLimitError();
    }
    const activeProviders = [
      ...new Set(
        (
          await Grant.find({ appId, connectionId, expiresAt: { $gt: new Date() } })
            .select({ provider: 1 })
            .lean()
        ).map((grant) => grant.provider as ProviderId),
      ),
    ];
    return {
      access_token: token,
      token_type: "Bearer" as const,
      expires_in: GRANT_DAYS * 86_400,
      provider: account.provider as ProviderId,
      providers: activeProviders,
      connection_id: connectionId,
      user: toUserProfile(connectionId, account),
    };
  }

  // ---------------------------------------------------------------- console management
  async function listAppConnections(ownerId: string) {
    const apps = await App.find({ ownerId }).lean();
    if (apps.length === 0) return [];
    const appMap = new Map(apps.map((app) => [String(app._id), app]));
    const grants = await Grant.find({ appId: { $in: [...appMap.keys()] } })
      .sort({ createdAt: -1 })
      .lean();
    const accounts = await ProviderAccount.find({
      _id: { $in: grants.map((grant) => grant.providerAccountId) },
    }).lean();
    const accountMap = new Map(accounts.map((account) => [String(account._id), account]));
    return grants.map((grant) => {
      const acc = accountMap.get(grant.providerAccountId);
      return {
        ...grant,
        appName: appMap.get(grant.appId)?.name ?? "Deleted app",
        clientId: appMap.get(grant.appId)?.clientId ?? "",
        accountLabel: acc?.label ?? "",
        email: acc?.email ?? null,
        name: acc?.name ?? null,
        username: acc?.username ?? null,
        plan: acc?.plan ?? null,
        dedicatedSandbox: true,
      };
    });
  }

  async function revokeAppConnection(
    ownerId: string,
    target: string | { id?: string; connectionId?: string },
  ) {
    const apps = await App.find({ ownerId }).select({ _id: 1 }).lean();
    const appIds = apps.map((app) => String(app._id));
    if (appIds.length === 0) return 0;
    const filter: Record<string, unknown> = { appId: { $in: appIds } };
    if (typeof target === "string") filter._id = target;
    else if (target.id) filter._id = target.id;
    else if (target.connectionId) filter.connectionId = target.connectionId;
    else return 0;
    return dropGrants(filter);
  }

  // ---------------------------------------------------------------- gateway
  /** Returns all active sibling grants sharing the same (appId, connectionId). */
  async function authenticateAll(
    { authorization, connection, provider: providerHint }: Credentials,
    /** An access token only tells who the person is. Using their AI takes the app's own secret. */
    needsSecret = false,
  ): Promise<{ primary: GrantRecord; grants: GrantRecord[]; providerHint?: string }> {
    const key = authorization?.match(/^Bearer ((?:oat|sec)_[\w-]+)$/)?.[1];
    if (needsSecret && key?.startsWith("oat_"))
      throw new GatewayError(
        401,
        "client_secret_required",
        "Call the AI from your server, with your client_secret as the API key and the X-Connection-Id header.",
      );
    const now = new Date();
    let primary: GrantRecord | null = null;
    let grants: GrantRecord[] = [];
    if (key?.startsWith("oat_")) {
      primary = await Grant.findOne({ tokenHash: sha256(key), expiresAt: { $gt: now } }).lean();
      if (primary) {
        const siblings = await Grant.find({
          appId: primary.appId,
          connectionId: primary.connectionId,
          expiresAt: { $gt: now },
        })
          .sort({ createdAt: -1 })
          .lean();
        grants = [primary, ...siblings.filter((item) => String(item._id) !== String(primary!._id))];
      }
    } else if (key) {
      const app = await App.findOne({ secretHash: sha256(key) }).lean();
      if (app && !connection)
        throw new GatewayError(400, "missing_connection", "Send the X-Connection-Id header.");
      if (app && connection) {
        grants = await Grant.find({
          appId: String(app._id),
          connectionId: connection,
          expiresAt: { $gt: now },
        })
          .sort({ createdAt: -1 })
          .lean();
        primary = grants[0] ?? null;
      }
    }
    if (!primary || grants.length === 0)
      throw new GatewayError(401, "invalid_token", "Invalid token or revoked access.");
    const owner = await App.findById(primary.appId).select({ ownerId: 1 }).lean();
    if (owner) {
      const paused = await pausedOf(owner.ownerId);
      if (paused.apps.has(primary.appId)) throw appPausedError();
      if (paused.connections.has(primary.connectionId))
        throw new GatewayError(
          402,
          "user_paused",
          "This user is paused because the app's owner is over their plan's limit.",
        );
    }
    return { primary, grants, providerHint: providerHint || undefined };
  }

  function resolveGrantForModel(
    grants: GrantRecord[],
    primary: GrantRecord,
    rawModel: string,
    providerHint?: string,
  ): { grant: GrantRecord; model: string } {
    const slash = rawModel.indexOf("/");
    if (slash > 0) {
      const prefix = rawModel.slice(0, slash);
      const rest = rawModel.slice(slash + 1);
      const matched = grants.find((grant) => grant.provider === prefix);
      if (matched && rest) return { grant: matched, model: rest };
    }
    if (providerHint) {
      const matched = grants.find((grant) => grant.provider === providerHint);
      if (!matched)
        throw new GatewayError(
          400,
          "provider_not_connected",
          `The provider "${providerHint}" isn't connected in this session.`,
          "model",
        );
      return { grant: matched, model: rawModel };
    }
    if (grants.length === 1) return { grant: primary, model: rawModel };

    const cacheKey = `${primary.appId}:${primary.connectionId}`;
    const cachedProvider = modelOwners.get(cacheKey)?.get(rawModel);
    if (cachedProvider) {
      const matched = grants.find((grant) => grant.provider === cachedProvider);
      if (matched) return { grant: matched, model: rawModel };
    }

    if (/^(claude|sonnet|opus|haiku|fable)/i.test(rawModel)) {
      const matched = grants.find((grant) => grant.provider === "claude");
      if (matched) return { grant: matched, model: rawModel };
    }
    if (/^(gpt|o1|o3|o4|codex)/i.test(rawModel)) {
      const matched = grants.find((grant) => grant.provider === "codex");
      if (matched) return { grant: matched, model: rawModel };
    }
    return { grant: primary, model: rawModel };
  }

  const count = (grant: GrantRecord, usage?: { input: number; output: number }) =>
    Grant.updateOne(
      { _id: grant._id },
      {
        $set: { lastUsedAt: new Date() },
        $inc: { requests: 1, inputTokens: usage?.input ?? 0, outputTokens: usage?.output ?? 0 },
      },
    ).catch((error) => console.error("usage update failed", error));

  async function* counted(grant: GrantRecord, events: AsyncIterable<ChatEvent>) {
    let usage: { input: number; output: number } | undefined;
    try {
      for await (const event of events) {
        if (event.type === "done") usage = event.usage;
        yield event;
      }
    } finally {
      await count(grant, usage);
    }
  }

  /** Standard OIDC-style userinfo endpoint returning the end-user's real AI identity. */
  async function getUserInfo(credentials: Credentials) {
    const { primary, grants } = await authenticateAll(credentials);
    const accounts = await ProviderAccount.find({
      _id: { $in: grants.map((grant) => grant.providerAccountId) },
    }).lean();
    const primaryAccount =
      accounts.find((acc) => String(acc._id) === primary.providerAccountId) ?? accounts[0];
    if (!primaryAccount) throw reconnectError();
    const proven = accounts.find((acc) => acc.email && EMAIL_IS_PROOF.has(acc.provider));
    const email = (EMAIL_IS_PROOF.has(primaryAccount.provider) && primaryAccount.email) || proven?.email || primaryAccount.email || null;
    const name =
      primaryAccount.name ??
      accounts.find((acc) => acc.name)?.name ??
      primaryAccount.username ??
      primaryAccount.label;
    const username =
      primaryAccount.username ?? accounts.find((acc) => acc.username)?.username ?? null;
    return {
      sub: primary.connectionId,
      id: primary.connectionId,
      provider_user_id: primaryAccount.subject,
      email,
      email_verified: Boolean(proven),
      name,
      username,
      plan: primaryAccount.plan ?? null,
      provider: primary.provider as ProviderId,
      providers: [...new Set(grants.map((grant) => grant.provider as ProviderId))],
    };
  }

  async function listModels(credentials: Credentials) {
    const { primary, grants, providerHint } = await authenticateAll(credentials, true);
    const targetGrants = providerHint
      ? grants.filter((grant) => grant.provider === providerHint)
      : grants;
    if (targetGrants.length === 0)
      throw new GatewayError(
        400,
        "provider_not_connected",
        `The provider "${providerHint}" isn't connected in this session.`,
      );

    const results = await Promise.allSettled(
      targetGrants.map(async (grant) => {
        const list = await withAccess(grant.providerAccountId, (token) =>
          provider(grant.provider).models(token),
        );
        return { grant, list };
      }),
    );
    const ok = results.filter(
      (
        result,
      ): result is PromiseFulfilledResult<{
        grant: GrantRecord;
        list: { id: string; name: string }[];
      }> => result.status === "fulfilled",
    );
    if (ok.length === 0) {
      const firstError = results.find((result) => result.status === "rejected");
      throw firstError?.status === "rejected"
        ? firstError.reason
        : new GatewayError(502, "provider_error", "Couldn't list models.");
    }

    const cacheKey = `${primary.appId}:${primary.connectionId}`;
    const ownerMap = modelOwners.get(cacheKey) ?? new Map<string, string>();
    const data: {
      id: string;
      object: "model";
      created: number;
      owned_by: string;
      display_name: string;
    }[] = [];
    for (const { grant, list } of ok.map((entry) => entry.value)) {
      for (const model of list) {
        ownerMap.set(model.id, grant.provider);
        data.push({
          id: model.id,
          object: "model",
          created: 0,
          owned_by: grant.provider,
          display_name: model.name,
        });
      }
    }
    modelOwners.set(cacheKey, ownerMap);
    return { object: "list", data };
  }

  async function chat(
    credentials: Credentials,
    body: unknown,
    signal: AbortSignal,
  ): Promise<Response> {
    const { primary, grants, providerHint } = await authenticateAll(credentials, true);
    const parsed: ChatRequest = parseChatRequest(body);
    const { grant, model } = resolveGrantForModel(grants, primary, parsed.model, providerHint);
    const request: ChatRequest = model === parsed.model ? parsed : { ...parsed, model };
    const stop = new AbortController();
    const cancel = AbortSignal.any([signal, stop.signal]);
    const { events, raw } = await withAccess(grant.providerAccountId, async (token) => {
      const result = await provider(grant.provider).chat(token, request, cancel);
      if (result.kind === "raw") return { raw: result.response, events: undefined };
      return { events: await peek(result.events), raw: undefined };
    });

    if (raw) {
      await count(grant);
      return new Response(raw.body, {
        status: raw.status,
        headers: {
          "content-type": raw.headers.get("content-type") ?? "application/json",
          "cache-control": "no-store",
        },
      });
    }
    const metered = counted(grant, events);
    if (!request.stream) return Response.json(await toCompletion(metered, request.model));
    return sse(
      toChunks(metered, request.model, request.stream_options?.include_usage ?? false),
      () => stop.abort(),
    );
  }

  return {
    config,
    providers: PROVIDER_IDS.filter((id) => providers[id]),
    sandboxName: sandbox?.name ?? "off",
    ensureSystemApp,
    usage,
    createApp,
    updateApp,
    rotateSecret,
    removeApp,
    listApps: (ownerId: string) => App.find({ ownerId }).sort({ createdAt: -1 }).lean(),
    appProviders,
    listAppConnections,
    revokeAppConnection,
    checkAuthorize,
    createLinkToken,
    deny,
    startConnect,
    finishConnect,
    exchangeCode,
    async revokeToken(
      clientId: string,
      clientSecret: string,
      tokenOrOptions: string | { token?: string; connectionId?: string; provider?: string },
    ) {
      const app = await authenticateApp(clientId, clientSecret);
      const appId = String(app._id);
      const opts = typeof tokenOrOptions === "string" ? { token: tokenOrOptions } : tokenOrOptions;
      let connectionId = opts.connectionId;
      if (!connectionId && opts.token) {
        const found = await Grant.findOne({ appId, tokenHash: sha256(opts.token) }).lean();
        if (!found) return;
        connectionId = found.connectionId;
      }
      if (!connectionId) return;
      await dropGrants({
        appId,
        connectionId,
        ...(opts.provider ? { provider: opts.provider } : {}),
      });
    },
    finishCliLoginByFlow: async (flowToken: string | undefined, params: URLSearchParams) =>
      (flowToken && (await cliLogin?.finish(sha256(flowToken), params))) ||
      `${config.webUrl}/connect?error=cli_signed_out`,
    cliLoginStatus: async (flowToken: string | undefined): Promise<CliLoginStatus> => {
      const flow = flowToken && sha256(flowToken);
      if (flow && agentSignIn?.has(flow)) return agentSignIn.status(flow);
      if (flow && cliLogin) return cliLogin.status(flow);
      return { status: "failed", message: "This sign-in expired. Start again." };
    },
    submitCliLoginCode: async (flowToken: string | undefined, code: string) => {
      if (!flowToken || !cliLogin)
        throw new GatewayError(400, "attempt_expired", "This sign-in expired. Start again.");
      const flow = sha256(flowToken);
      return agentSignIn?.has(flow) ? agentSignIn.submit(flow, code) : cliLogin.submitCode(flow, code);
    },
    cancelCliLogin: (flowToken: string | undefined) => {
      if (!flowToken) return;
      agentSignIn?.cancel(sha256(flowToken));
      cliLogin?.cancel(sha256(flowToken));
    },
    getUserInfo,
    listModels,
    chat,
  };
}
export type Kit = ReturnType<typeof createKit>;

async function peek<T>(events: AsyncGenerator<T>): Promise<AsyncGenerator<T>> {
  const first = await events.next();
  return (async function* () {
    try {
      if (!first.done) yield first.value;
      yield* events;
    } finally {
      await events.return(undefined);
    }
  })();
}

function sse(events: AsyncGenerator<unknown>, onCancel: () => void) {
  const encoder = new TextEncoder();
  const line = (data: unknown) => encoder.encode(`data: ${JSON.stringify(data)}\n\n`);
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await events.next();
          if (!next.done) {
            controller.enqueue(line(next.value));
            return;
          }
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        } catch (error) {
          if (!(error instanceof GatewayError)) console.error("stream failed:", error);
          const known =
            error instanceof GatewayError
              ? error
              : new GatewayError(502, "stream_interrupted", "The response was interrupted.");
          controller.enqueue(line(known.toJSON()));
        }
        controller.close();
      },
      async cancel() {
        onCancel();
        await events.return(undefined).catch(() => {});
      },
    }),
    { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } },
  );
}
