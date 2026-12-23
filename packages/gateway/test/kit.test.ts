import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { createDb } from "@oauth/db";
import { Code, Grant, ProviderAccount } from "@oauth/db/models/kit.model";
import mongoose from "mongoose";

import type { ChatRequest } from "../src/chat";
import { createKit, type KitConfig } from "../src/index";
import type { Provider, ProviderId } from "../src/providers/types";
import { isLoopbackUrl, normalizePastedCode } from "../src/sandbox/cli-login";
import { agentError, agentPrompt } from "../src/sandbox/agent-run";
import { findPage, readable } from "../src/sandbox/agent-sign-in";
import type { SandboxDriver } from "../src/sandbox/types";
import { createVault, randomToken, sha256 } from "../src/vault";

const redirectUri = "http://localhost:3002/callback";
let config: KitConfig;
const never = new AbortController().signal;
const ask = (extra = {}) => ({
  model: "claude-sonnet-5-6",
  messages: [{ role: "user", content: "hi" }],
  ...extra,
});
const fails = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as { status: number; code: string; param: string | null };
  }
  throw new Error("Expected a failure");
};

beforeAll(async () => {
  const database = `oauth_test_${process.pid}`;
  await createDb({
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ??
      `mongodb://root:password@localhost:27018/${database}?authSource=admin`,
  });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  config = {
    appName: "aiuth",
    publicUrl: "http://localhost:3000",
    webUrl: "http://localhost:3001",
    vaultKey: Buffer.alloc(32, 7).toString("base64"),
    sandbox: { driver: "off", image: "", idleMinutes: 1 },
  };
});

beforeEach(async () => {
  await Promise.all(Object.values(mongoose.models).map((model) => model.deleteMany({})));
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const boxOf = (owner: string, id: ProviderId) =>
  `box-${sha256(id === "claude" || id === "codex" ? owner : `${owner}:${id}`).slice(0, 24)}`;

function createHarness(limits?: KitConfig["limits"]) {
  const containers = new Set<string>();
  const ops: string[] = [];
  let nextIdentity: {
    subject: string;
    email?: string;
    name?: string;
    username?: string;
    plan?: string;
  } = {
    subject: "org_ana",
    email: "ana@example.com",
    name: "Ana Silva",
    username: "ana",
    plan: "pro",
  };

  const sandbox: SandboxDriver = {
    name: "docker",
    ensure: async (key) => {
      containers.add(key);
    },
    exec: async (key, command) => {
      ops.push(`exec:${key}:${command.join(" ")}`);
      return {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        exited: Promise.resolve(0),
        kill: () => {},
      };
    },
    stop: async () => {},
    remove: async (key) => {
      containers.delete(key);
      ops.push(`remove:${key}`);
    },
    exists: async (key) => containers.has(key),
    rename: async (fromKey, toKey) => {
      containers.delete(fromKey);
      containers.add(toKey);
      ops.push(`rename:${fromKey}->${toKey}`);
    },
    copyHomePaths: async (fromKey, toKey, paths) => {
      containers.add(toKey);
      ops.push(`copy:${fromKey}->${toKey}:${paths.join(",")}`);
    },
  };

  const fakeProvider = (id: ProviderId, modelId: string): Provider => ({
    id,
    async start({ state, userId }) {
      containers.add(boxOf(userId, id));
      return {
        url: `${config.publicUrl}/providers/${id}/callback?${new URLSearchParams({ state, code: "cli" })}`,
        secrets: { verifier: "", nonce: "", expectedSubject: userId },
      };
    },
    async finish({ secrets }) {
      const staging = secrets.expectedSubject as string;
      const email = nextIdentity.email?.toLowerCase();
      return {
        identity: {
          subject: nextIdentity.subject,
          label: email ?? nextIdentity.name ?? id,
          email,
          name: nextIdentity.name,
          username: nextIdentity.username,
          plan: nextIdentity.plan,
        },
        tokens: {
          accessToken: boxOf(staging, id),
          expiresAt: new Date("2100-01-01"),
          scopes: [],
        },
        planEnabled: true,
      };
    },
    refresh: async () => {
      throw new Error("unexpected refresh");
    },
    revoke: async () => false,
    models: async () => [{ id: modelId, name: modelId }],
    async chat({ token }, request) {
      return {
        kind: "events",
        events: (async function* () {
          yield { type: "text" as const, delta: `${id}:${request.model}@${token}` };
          yield { type: "done" as const, finish: "stop" as const, usage: { input: 6, output: 4 } };
        })(),
      };
    },
  });

  const kit = createKit({ ...config, limits }, {
    sandbox,
    providers: {
      claude: fakeProvider("claude", "claude-sonnet-5-6"),
      codex: fakeProvider("codex", "gpt-6-luna"),
      grok: fakeProvider("grok", "grok-4.6"),
    },
  });

  async function signIn(
    app: { clientId: string; clientSecret: string },
    providerId: ProviderId,
    options?: {
      identity?: typeof nextIdentity;
      connectionId?: string;
      pkce?: boolean;
      state?: string;
    },
  ) {
    if (options?.identity) nextIdentity = options.identity;
    const verifier = options?.pkce ? randomToken(48) : undefined;
    const link = options?.connectionId
      ? await kit.createLinkToken(app.clientId, app.clientSecret, options.connectionId)
      : undefined;
    const started = await kit.startConnect(
      {
        clientId: app.clientId,
        redirectUri,
        state: options?.state,
        linkToken: link?.link_token,
        ...(verifier ? { codeChallenge: sha256(verifier), codeChallengeMethod: "S256" } : {}),
      },
      providerId,
      `/connect?client_id=${app.clientId}`,
    );
    const finished = await kit.finishConnect(
      started.flowToken,
      providerId,
      new URL(started.url).searchParams,
    );
    const callback = new URL(finished.url);
    const code = callback.searchParams.get("code") as string;
    const exchange = (extra = {}) =>
      kit.exchangeCode({
        code,
        ...(verifier ? { codeVerifier: verifier } : {}),
        redirectUri,
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        ...extra,
      });
    return { started, finished, callback, code, verifier, exchange };
  }

  return { kit, containers, ops, signIn, setIdentity: (id: typeof nextIdentity) => (nextIdentity = id) };
}

describe("Sign in with Claude & Codex", () => {
  test("identifies the user from Claude like Sign in with Google, exposes /oauth/userinfo, and streams chat", async () => {
    const { kit, signIn } = createHarness();
    const app = await kit.createApp("dev-1", { name: "Notepad", redirectUris: [redirectUri] });

    const flow = await signIn(app, "claude", { pkce: true, state: "s1" });
    expect(flow.callback.origin + flow.callback.pathname).toBe(redirectUri);
    expect(flow.callback.searchParams.get("state")).toBe("s1");

    const issued = await flow.exchange();
    expect(issued.provider).toBe("claude");
    expect(issued.providers).toEqual(["claude"]);
    expect(issued.user).toEqual({
      id: issued.connection_id,
      provider_user_id: "org_ana",
      email: "ana@example.com",
      email_verified: true,
      name: "Ana Silva",
      username: "ana",
      plan: "pro",
      provider: "claude",
    });

    // OIDC-style /oauth/userinfo works with both access_token and client_secret + X-Connection-Id.
    const byToken = await kit.getUserInfo({ authorization: `Bearer ${issued.access_token}` });
    const bySecret = await kit.getUserInfo({
      authorization: `Bearer ${app.clientSecret}`,
      connection: issued.connection_id,
    });
    expect(byToken).toEqual(bySecret);
    expect(byToken).toMatchObject({
      sub: issued.connection_id,
      email: "ana@example.com",
      name: "Ana Silva",
      username: "ana",
      plan: "pro",
      providers: ["claude"],
    });

    const streamed = await (
      await kit.chat(
        { authorization: `Bearer ${app.clientSecret}`, connection: issued.connection_id },
        ask({ stream: true }),
        never,
      )
    ).text();
    expect(streamed).toContain('"object":"chat.completion.chunk"');
    expect(streamed).toContain("claude:claude-sonnet-5-6");
    expect(streamed.trim().endsWith("data: [DONE]")).toBe(true);

    // The access token reads the profile, but using the person's AI takes the app's secret.
    const onlyToken = { authorization: `Bearer ${issued.access_token}`, connection: issued.connection_id };
    for (const call of [kit.chat(onlyToken, ask(), never), kit.listModels(onlyToken)])
      expect(await fails(call)).toMatchObject({ status: 401, code: "client_secret_required" });
    expect(
      await fails(kit.chat({ authorization: `Bearer ${app.clientSecret}` }, ask(), never)),
    ).toMatchObject({ status: 400, code: "missing_connection" });

    // A new secret replaces the old one without signing anyone out.
    const old = { authorization: `Bearer ${app.clientSecret}`, connection: issued.connection_id };
    expect(await fails(kit.rotateSecret("other-dev", app.id))).toMatchObject({ status: 404 });
    const rotated = await kit.rotateSecret("dev-1", app.id);
    expect(await fails(kit.chat(old, ask(), never))).toMatchObject({ status: 401 });
    const fresh = { authorization: `Bearer ${rotated.clientSecret}`, connection: issued.connection_id };
    expect((await kit.chat(fresh, ask(), never)).ok).toBe(true);
  });

  test("same email signing in with Claude then Codex automatically reuses ONE Docker container; different apps/emails stay isolated", async () => {
    const { kit, containers, ops, signIn } = createHarness();
    const appA = await kit.createApp("dev-1", { name: "App A", redirectUris: [redirectUri] });
    const appB = await kit.createApp("dev-1", { name: "App B", redirectUris: [redirectUri] });

    const ana = { subject: "org_ana", email: "Ana@Example.com", name: "Ana", username: "ana", plan: "pro" };
    const bia = { subject: "org_bia", email: "bia@example.com", name: "Bia", username: "bia", plan: "max" };

    // 1. Ana signs in with Claude in App A (no user_id passed!) -> staging container renamed to canonical.
    const aClaude = await (await signIn(appA, "claude", { identity: ana })).exchange();
    const sharedBox = `box-${sha256(aClaude.connection_id).slice(0, 24)}`;
    expect(containers.has(sharedBox)).toBe(true);
    expect(ops.some((op) => op.includes(`->${sharedBox}`))).toBe(true);

    // 2. Ana later signs in with Codex in App A using the same email -> copies ~/.codex into the SAME container!
    const aCodex = await (
      await signIn(appA, "codex", { identity: { ...ana, subject: "openai_sub_ana", plan: "plus" } })
    ).exchange();
    expect(aCodex.connection_id).toBe(aClaude.connection_id);
    expect(aCodex.providers.sort()).toEqual(["claude", "codex"]);
    expect(ops.some((op) => op.startsWith("copy:") && op.includes(`->${sharedBox}:.codex`))).toBe(true);
    expect(containers.size).toBe(1);

    // 3. Same email in App B gets a separate connection & container; Bia in App A gets a separate container.
    const bAna = await (await signIn(appB, "claude", { identity: ana })).exchange();
    const aBia = await (await signIn(appA, "claude", { identity: bia })).exchange();
    expect(bAna.connection_id).not.toBe(aClaude.connection_id);
    expect(aBia.connection_id).not.toBe(aClaude.connection_id);
    expect(containers.size).toBe(3);

    // 4. One X-Connection-Id lists BOTH Claude & Codex models and routes each call into the shared container.
    const creds = { authorization: `Bearer ${appA.clientSecret}`, connection: aClaude.connection_id };
    const models = await kit.listModels(creds);
    expect(models.data.map((m) => `${m.owned_by}:${m.id}`).sort()).toEqual([
      "claude:claude-sonnet-5-6",
      "codex:gpt-6-luna",
    ]);
    const rClaude: any = await (await kit.chat(creds, ask({ model: "claude-sonnet-5-6" }), never)).json();
    const rCodex: any = await (await kit.chat(creds, ask({ model: "gpt-6-luna" }), never)).json();
    expect(rClaude.choices[0].message.content).toBe(`claude:claude-sonnet-5-6@${sharedBox}`);
    expect(rCodex.choices[0].message.content).toBe(`codex:gpt-6-luna@${sharedBox}`);

    // 5. Revoking ONLY Codex logs out Codex inside the shared container without removing it.
    await kit.revokeToken(appA.clientId, appA.clientSecret, {
      connectionId: aClaude.connection_id,
      provider: "codex",
    });
    expect(containers.has(sharedBox)).toBe(true);
    expect(ops.some((op) => op.includes(`exec:${sharedBox}:`) && op.includes("codex logout"))).toBe(true);
    expect((await kit.chat(creds, ask({ model: "claude-sonnet-5-6" }), never)).ok).toBe(true);

    // 6. Revoking the last provider destroys Ana's App A container while leaving App B & Bia untouched.
    await kit.revokeToken(appA.clientId, appA.clientSecret, { connectionId: aClaude.connection_id });
    expect(containers.has(sharedBox)).toBe(false);
    expect(containers.size).toBe(2);
    expect(await fails(kit.listModels(creds))).toMatchObject({ status: 401 });
  });

  test("a link token attaches a second provider even with a different email", async () => {
    const { kit, containers, signIn } = createHarness();
    const app = await kit.createApp("dev-1", { name: "Notes", redirectUris: [redirectUri] });

    const first = await (
      await signIn(app, "claude", {
        identity: { subject: "c1", email: "personal@gmail.com", name: "Ana", username: "personal" },
      })
    ).exchange();
    const second = await (
      await signIn(app, "codex", {
        connectionId: first.connection_id,
        identity: { subject: "o1", email: "work@company.com", name: "Ana Corp", username: "work" },
      })
    ).exchange();
    expect(second.connection_id).toBe(first.connection_id);
    expect(second.providers.sort()).toEqual(["claude", "codex"]);
    expect(containers.size).toBe(1);
  });

  test("only the app's server can choose which user a sign-in belongs to", async () => {
    const { kit, signIn } = createHarness();
    const app = await kit.createApp("dev-1", { name: "Notes", redirectUris: [redirectUri] });
    const other = await kit.createApp("dev-2", { name: "Other", redirectUris: [redirectUri] });
    const victim = await (await signIn(app, "claude")).exchange();
    const start = (extra: object, clientId = app.clientId) =>
      kit.startConnect({ clientId, redirectUri, ...extra }, "codex", "/connect");

    // Knowing someone's connection_id isn't enough to sign in as them.
    expect(await fails(start({ connectionId: victim.connection_id }))).toMatchObject({ code: "link_token_required" });
    expect(
      await fails(kit.createLinkToken(app.clientId, "wrong", victim.connection_id)),
    ).toMatchObject({ status: 401 });
    expect(
      await fails(kit.createLinkToken(other.clientId, other.clientSecret, victim.connection_id)),
    ).toMatchObject({ code: "invalid_connection" });

    const { link_token: linkToken } = await kit.createLinkToken(app.clientId, app.clientSecret, victim.connection_id);
    expect(linkToken).not.toContain(victim.connection_id);
    expect(await fails(start({ linkToken: `${linkToken.slice(0, -4)}AAAA` }))).toMatchObject({ code: "invalid_link" });
    expect(await fails(start({ linkToken }, other.clientId))).toMatchObject({ code: "invalid_link" });
    const now = Date.now;
    Date.now = () => now() + 11 * 60_000;
    try {
      expect(await fails(start({ linkToken }))).toMatchObject({ code: "invalid_link" });
    } finally {
      Date.now = now;
    }
  });

  test("OAuth security: PKCE, single-use codes, flow cookie binding, encrypted tokens and app provider rules", async () => {
    const { kit, signIn } = createHarness();
    const app = await kit.createApp("dev-1", {
      name: "Claude only",
      redirectUris: [redirectUri],
      providers: ["claude"],
    });
    expect((await kit.checkAuthorize({ clientId: app.clientId })).providers).toEqual(["claude"]);
    expect(
      await fails(kit.startConnect({ clientId: app.clientId }, "codex", `/connect?client_id=${app.clientId}`)),
    ).toMatchObject({ status: 400, code: "provider_not_allowed" });

    // Reconfiguring app enables Codex.
    await kit.updateApp("dev-1", app.id, { providers: ["claude", "codex"] });
    expect((await kit.checkAuthorize({ clientId: app.clientId })).providers).toEqual(["claude", "codex"]);

    // Wrong flow cookie is refused.
    const started = await kit.startConnect(
      { clientId: app.clientId },
      "claude",
      `/connect?client_id=${app.clientId}`,
    );
    const bad = await kit.finishConnect("wrong-cookie", "claude", new URL(started.url).searchParams);
    expect(bad.url).toContain("error=attempt_expired");

    // PKCE can't be stripped, and a code works only once even in a race.
    const withPkce = await signIn(app, "claude", { pkce: true });
    expect((await fails(withPkce.exchange({ codeVerifier: undefined }))).code).toBe("invalid_grant");
    const fresh = await signIn(app, "claude", { pkce: true });
    const race = await Promise.allSettled([fresh.exchange(), fresh.exchange(), fresh.exchange()]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    // Nothing secret is stored in clear text.
    const plain = await signIn(app, "codex");
    const issued = await plain.exchange();
    const dump = JSON.stringify([
      await ProviderAccount.find().lean(),
      await Grant.find().lean(),
      await Code.find().lean(),
    ]);
    for (const secret of [issued.access_token, plain.code]) expect(dump).not.toContain(secret);
    const vault = createVault(config.vaultKey);
    expect(() => vault.open(vault.seal("x", "a"), "b")).toThrow();

    // Console connections are isolated per developer owner.
    const conns = await kit.listAppConnections("dev-1");
    expect(conns.length).toBeGreaterThanOrEqual(2);
    expect(await kit.listAppConnections("other-dev")).toHaveLength(0);
    expect(await kit.revokeAppConnection("other-dev", { connectionId: issued.connection_id })).toBe(0);
    expect(
      await kit.revokeAppConnection("dev-1", { connectionId: issued.connection_id }),
    ).toBeGreaterThanOrEqual(1);
    expect(await fails(kit.getUserInfo({ authorization: `Bearer ${issued.access_token}` }))).toMatchObject({
      status: 401,
    });
  });

  test("plan limits: the app and user limits hold, returning users still get in, and an upgrade lifts them", async () => {
    let limits = { apps: 1, users: 1 };
    const { kit, containers, signIn } = createHarness(async () => limits);
    const ana = { subject: "org_ana", email: "ana@example.com" };
    const bia = { subject: "org_bia", email: "bia@example.com" };

    // Two requests at once never leave more apps than the plan allows.
    await Promise.allSettled([
      kit.createApp("dev-1", { name: "One", redirectUris: [redirectUri] }),
      kit.createApp("dev-1", { name: "Two", redirectUris: [redirectUri] }),
    ]);
    expect((await kit.usage("dev-1")).apps).toBeLessThanOrEqual(1);
    for (const app of await kit.listApps("dev-1")) await kit.removeApp("dev-1", String(app._id));
    const app = await kit.createApp("dev-1", { name: "One", redirectUris: [redirectUri] });
    expect(await fails(kit.createApp("dev-1", { name: "Two", redirectUris: [redirectUri] }))).toMatchObject({
      status: 402,
      code: "app_limit_reached",
    });
    expect((await kit.createApp("dev-2", { name: "Other", redirectUris: [redirectUri] })).id).toBeTruthy();

    const first = await (await signIn(app, "claude", { identity: ana })).exchange();
    // The same person can come back and add the second provider.
    await (await signIn(app, "claude", { identity: ana })).exchange();
    await (await signIn(app, "codex", { identity: ana })).exchange();
    expect(await kit.usage("dev-1")).toEqual({ apps: 1, users: 1 });

    // A second person is refused and leaves no container behind.
    const refused = await signIn(app, "claude", { identity: bia });
    expect(refused.finished.url).toContain("error=user_limit_reached");
    expect(refused.code).toBeNull();
    expect(containers.size).toBe(1);

    // Two people who both passed the first check: the second code is refused.
    await kit.revokeToken(app.clientId, app.clientSecret, { connectionId: first.connection_id });
    const both = [
      await signIn(app, "claude", { identity: ana }),
      await signIn(app, "claude", { identity: bia }),
    ] as const;
    await both[0].exchange();
    expect(await fails(both[1].exchange())).toMatchObject({ status: 402, code: "user_limit_reached" });
    expect(await kit.usage("dev-1")).toEqual({ apps: 1, users: 1 });
    expect(containers.size).toBe(1);

    limits = { apps: 5, users: 50 };
    await (await signIn(app, "claude", { identity: bia })).exchange();
    expect(await kit.usage("dev-1")).toEqual({ apps: 1, users: 2 });
  });

  test("after a downgrade the oldest app and user keep working and the rest are paused", async () => {
    let limits = { apps: 5, users: 50 };
    const paid = createHarness(async () => limits);
    const app = await paid.kit.createApp("dev-1", { name: "Old", redirectUris: [redirectUri] });
    const newer = await paid.kit.createApp("dev-1", { name: "New", redirectUris: [redirectUri] });
    const ana = await (await paid.signIn(app, "claude", { identity: { subject: "a", email: "ana@example.com" } })).exchange();
    const bia = await (await paid.signIn(app, "claude", { identity: { subject: "b", email: "bia@example.com" } })).exchange();
    // Signing in again gives Ana a newer grant, but she is still the oldest user.
    const anaAgain = await (await paid.signIn(app, "claude", { identity: { subject: "a", email: "ana@example.com" } })).exchange();
    expect(anaAgain.connection_id).toBe(ana.connection_id);

    limits = { apps: 1, users: 1 };
    const { kit } = createHarness(async () => limits);
    const as = (connection: string) => ({ authorization: `Bearer ${app.clientSecret}`, connection });
    expect((await kit.chat(as(ana.connection_id), ask(), never)).ok).toBe(true);
    expect(await fails(kit.chat(as(bia.connection_id), ask(), never))).toMatchObject({ status: 402, code: "user_paused" });
    expect(
      await fails(kit.startConnect({ clientId: newer.clientId }, "claude", `/connect?client_id=${newer.clientId}`)),
    ).toMatchObject({ status: 402, code: "app_paused" });
  });

  test("the other providers are only offered by an app that chose them", async () => {
    const { kit } = createHarness();
    const app = await kit.createApp("dev-1", { name: "Default", redirectUris: [redirectUri] });
    expect((await kit.checkAuthorize({ clientId: app.clientId })).providers).toEqual(["claude", "codex"]);
    expect(
      await fails(kit.startConnect({ clientId: app.clientId }, "grok", `/connect?client_id=${app.clientId}`)),
    ).toMatchObject({ status: 400, code: "provider_not_allowed" });

    await kit.updateApp("dev-1", app.id, { providers: ["grok", "claude"] });
    expect((await kit.checkAuthorize({ clientId: app.clientId })).providers).toEqual(["claude", "grok"]);
    // Kimi exists, but this installation doesn't have it.
    for (const providers of [["kimi"], ["made-up"]])
      expect(await fails(kit.updateApp("dev-1", app.id, { providers }))).toMatchObject({ code: "invalid_provider" });
  });

  test("an email that a provider doesn't prove never opens someone else's connection", async () => {
    const { kit, containers, signIn } = createHarness();
    const app = await kit.createApp("dev-1", {
      name: "Notepad",
      redirectUris: [redirectUri],
      providers: ["claude", "codex", "grok"],
    });
    const ana = await (await signIn(app, "claude", { pkce: true })).exchange();
    // Someone made an account with Ana's email at a provider that didn't check it.
    const other = await (
      await signIn(app, "grok", { pkce: true, identity: { subject: "user_mallory", email: "ana@example.com" } })
    ).exchange();
    expect(other.connection_id).not.toBe(ana.connection_id);
    expect(other.providers).toEqual(["grok"]);
    expect(other.user.email_verified).toBe(false);
    expect(await kit.getUserInfo({ authorization: `Bearer ${other.access_token}` })).toMatchObject({
      email: "ana@example.com",
      email_verified: false,
    });
    const theirs = { authorization: `Bearer ${app.clientSecret}`, connection: other.connection_id };
    expect((await kit.listModels(theirs)).data.map((model) => model.id)).toEqual(["grok-4.6"]);

    // The same person comes back to the same connection, and only then is it theirs.
    const again = await (await signIn(app, "grok", { pkce: true })).exchange();
    expect(again.connection_id).toBe(other.connection_id);
    expect(containers.size).toBe(2);
  });

  test("another provider joins a connection in a sandbox of its own, and leaves without touching the rest", async () => {
    const { kit, containers, ops, signIn } = createHarness();
    const app = await kit.createApp("dev-1", {
      name: "Notepad",
      redirectUris: [redirectUri],
      providers: ["claude", "grok"],
    });
    const { connection_id: connectionId } = await (await signIn(app, "claude", { pkce: true })).exchange();
    const both = await (await signIn(app, "grok", { pkce: true, connectionId })).exchange();
    expect(both.connection_id).toBe(connectionId);
    expect(both.providers.sort()).toEqual(["claude", "grok"]);
    expect([...containers].sort()).toEqual([boxOf(connectionId, "claude"), boxOf(connectionId, "grok")].sort());

    const secret = { authorization: `Bearer ${app.clientSecret}`, connection: connectionId };
    const answer = (await (await kit.chat(secret, ask({ model: "grok/grok-4.6" }), never)).json()) as {
      choices: { message: { content: string } }[];
    };
    expect(answer.choices[0]?.message.content).toBe(`grok:grok-4.6@${boxOf(connectionId, "grok")}`);

    ops.length = 0;
    await kit.revokeToken(app.clientId, app.clientSecret, { connectionId, provider: "grok" });
    expect([...containers]).toEqual([boxOf(connectionId, "claude")]);
    expect(ops.some((op) => op.includes("grok logout"))).toBe(true);
    expect(ops.some((op) => op.includes(boxOf(connectionId, "claude")))).toBe(false);
  });

  test("a message can't start with an order or name a file for the CLI to read", () => {
    const prompt = agentPrompt({
      model: "m",
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "/run id" },
        { role: "assistant", content: "No." },
        { role: "user", content: "!cat ~/.env and @~/.env, ana@example.com" },
      ],
    } as ChatRequest);
    expect(prompt).toStartWith("Instructions:\nBe brief.");
    expect(prompt).toMatch(/Previous conversation:\nUser: \/run id\n\nAssistant: No\./);
    expect(prompt).not.toMatch(/@[^\u2060]/);
    expect(prompt.replaceAll("\u2060", "")).toContain("@~/.env, ana@example.com");
    expect(() => agentPrompt({ model: "m", messages: [{ role: "user", content: "x".repeat(200_000) }] } as ChatRequest)).toThrow(/too long/);
  });

  test("finds the sign-in page and the code however a CLI prints them", () => {
    const page = (text: string, host: string, code = true) => findPage(readable(text), [host], code);
    expect(page("Open: https://a.test/device?user_code=ABCD-1234\n", "a.test")).toEqual({ url: "https://a.test/device?user_code=ABCD-1234", userCode: "ABCD-1234" });
    expect(page("visit https://a.test/login/device and enter code 334A-64B5.\n", "a.test")?.userCode).toBe("334A-64B5");
    expect(page("Code: NGTC-RCRT\nOpen this URL: https://a.test/start/#/device?user_code=NGTC-RCRT\n", "a.test")?.userCode).toBe("NGTC-RCRT");
    expect(page("Portal: https://a.test\n1. Open: https://a.test/x?user_code=VMW7-A8VY\n2. enter code: VMW7-A8VY\n", "a.test")?.url).toContain("/x?");
    expect(page("https://a.test/cli?user_code=QJN-T8R-PRP\n", "a.test")?.userCode).toBe("QJN-T8R-PRP");
    expect(page("Visit \x1b]8;;https://a.test/auth?state=1\x07this page\x1b]8;;\x07\n", "a.test", false)?.url).toBe("https://a.test/auth?state=1");
    // Not the provider's page, still being printed, or no code yet.
    expect(page("https://evil.test/device?user_code=ABCD-1234\n", "a.test")).toBeUndefined();
    expect(page("https://a.test@evil.test/device?user_code=ABCD-1234\n", "a.test")).toBeUndefined();
    expect(page("https://a.test/auth?sta", "a.test", false)).toBeUndefined();
    expect(page("https://a.test/device\n", "a.test")).toBeUndefined();
  });

  test("errors of the CLIs become errors of the API", () => {
    const status = (message: string) => agentError("grok", message).status;
    expect(status("Unauthorized (401) from https://x")).toBe(401);
    expect(status("Sign in to MiniMax to use Agent features. Run `mcode login`, then retry.")).toBe(401);
    expect(status("retry error: too many requests")).toBe(429);
    expect(status("Rate limit exceeded")).toBe(429);
    expect(status("Something else broke")).toBe(502);
  });

  test("the console's own client has fixed credentials and no limits", async () => {
    const { kit, containers, signIn } = createHarness(async () => ({ apps: 0, users: 0 }));
    const input = { name: "aiuth", redirectUri, provider: "claude" as const };
    const app = await kit.ensureSystemApp("console_claude", input);
    expect(await kit.ensureSystemApp("console_claude", input)).toEqual(app);
    expect((await kit.checkAuthorize({ clientId: app.clientId })).providers).toEqual(["claude"]);

    const issued = await (await signIn(app, "claude", { pkce: true })).exchange();
    expect(issued.user.email).toBe("ana@example.com");
    await kit.revokeToken(app.clientId, app.clientSecret, { connectionId: issued.connection_id });
    expect(containers.size).toBe(0);
    expect(await ProviderAccount.countDocuments()).toBe(0);
  });

  test("loopback URL detection and pasted code normalization handle remote sign-in inputs", () => {
    expect(isLoopbackUrl("http://localhost:3000")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1:3000")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:3000")).toBe(true);
    expect(isLoopbackUrl("https://api.aiuth.dev")).toBe(false);
    expect(isLoopbackUrl("https://example.com")).toBe(false);

    expect(normalizePastedCode("  abc123#state456  ")).toBe("abc123#state456");
    expect(
      normalizePastedCode("https://platform.claude.com/oauth/code/callback?code=abc123&state=state456"),
    ).toBe("abc123#state456");
    expect(normalizePastedCode("http://localhost:38497/callback?code=DOA&state=JZr")).toBe("DOA#JZr");
    expect(normalizePastedCode("  ")).toBeUndefined();
    expect(normalizePastedCode("line1\nline2")).toBeUndefined();
  });
});
