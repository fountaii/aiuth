import { afterAll, describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { genericOAuth } from "better-auth/plugins";

import { type AiuthOptions, aiuth, aiuthClientOptions, getConnectionId } from "../src/index";
import { CLIENT_ID, CLIENT_SECRET, type Person, startFakeAiuth } from "./fake-aiuth";

const APP = "http://localhost:4000";
const server = startFakeAiuth();
afterAll(() => server.stop());

const claude: Person = {
  connectionId: "con_ana",
  email: "ana@example.com",
  emailVerified: true,
  name: "Ana",
  provider: "claude",
};
const grok: Person = { ...claude, connectionId: "con_grok", emailVerified: false, provider: "grok" };

function createApp(options: Partial<AiuthOptions> = {}) {
  const db: Record<string, any[]> = { user: [], session: [], account: [], verification: [] };
  const auth = betterAuth({
    baseURL: APP,
    secret: "a-secret-that-is-only-for-these-tests",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    plugins: [
      genericOAuth({
        config: [
          aiuth({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, baseURL: server.url, ...options }),
        ],
      }),
    ],
  });
  return { auth, db };
}
type App = ReturnType<typeof createApp>;

const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

async function start({ auth }: App, additionalParams?: Record<string, string>) {
  const response = await auth.handler(
    new Request(`${APP}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: APP },
      body: JSON.stringify({ provider: "aiuth", callbackURL: "/notes", additionalParams }),
    }),
  );
  expect(response.status).toBe(200);
  const { url } = (await response.json()) as { url: string };
  return { url, cookie: cookiesOf(response) };
}

const finish = ({ auth }: App, callback: URL, cookie: string) =>
  auth.handler(new Request(callback.toString(), { headers: { cookie } }));

async function signIn(app: App, person: Person) {
  const started = await start(app);
  const response = await finish(app, server.approve(started.url, person), started.cookie);
  return { location: response.headers.get("location") ?? "", cookie: cookiesOf(response) };
}

describe("aiuth()", () => {
  test("uses the hosted server unless told otherwise", () => {
    const hosted = aiuth({ clientId: "a", clientSecret: "b" });
    expect(hosted.providerId).toBe("aiuth");
    expect(hosted.authorizationUrl).toBe("https://api.aiuth.dev/oauth/authorize");
    expect(aiuth({ clientId: "a", clientSecret: "b", baseURL: "http://localhost:3000/" }).tokenUrl).toBe(
      "http://localhost:3000/oauth/token",
    );
  });

  test("starts with PKCE and state, and never sends the secret to the browser", async () => {
    const { url } = await start(createApp({ provider: "claude" }));
    const query = new URL(url).searchParams;
    expect(url).toStartWith(`${server.url}/oauth/authorize?`);
    expect(query.get("client_id")).toBe(CLIENT_ID);
    expect(query.get("provider")).toBe("claude");
    expect(query.get("redirect_uri")).toBe(`${APP}/api/auth/callback/aiuth`);
    expect(query.get("code_challenge_method")).toBe("S256");
    expect(query.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(query.get("state")).toBeTruthy();
    expect(url).not.toContain(CLIENT_SECRET);
  });

  test("lets each button choose the AI", async () => {
    const app = createApp();
    expect(new URL((await start(app)).url).searchParams.has("provider")).toBe(false);
    const { url } = await start(app, { provider: "codex" });
    expect(new URL(url).searchParams.get("provider")).toBe("codex");
  });
});

describe("sign-in", () => {
  test("creates the user and a session, and keeps the connection_id", async () => {
    const app = createApp();
    const { location, cookie } = await signIn(app, claude);
    expect(location).toBe("/notes");

    const session = await app.auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user).toMatchObject({ name: "Ana", email: "ana@example.com", emailVerified: true });
    expect(app.db.account).toHaveLength(1);
    expect(app.db.account?.[0]).toMatchObject({ providerId: "aiuth", accountId: "con_ana" });
    expect(await getConnectionId(app.auth, session!.user.id)).toBe("con_ana");
  });

  test("the saved connection reaches the AI with the client secret", async () => {
    const app = createApp();
    await signIn(app, claude);
    const connectionId = await getConnectionId(app.auth, app.db.user?.[0].id);
    const ai = aiuthClientOptions({
      connectionId: connectionId!,
      clientSecret: CLIENT_SECRET,
      baseURL: server.url,
    });
    const response = await fetch(`${ai.baseURL}/models`, {
      headers: { authorization: `Bearer ${ai.apiKey}`, ...ai.defaultHeaders },
    });
    expect(response.status).toBe(200);
  });

  test("signing in again finds the same user", async () => {
    const app = createApp();
    await signIn(app, claude);
    await signIn(app, { ...claude, email: "new-address@example.com" });
    expect(app.db.user).toHaveLength(1);
    expect(app.db.account).toHaveLength(1);
  });

  test("an email that nobody proved stays unverified", async () => {
    const app = createApp();
    expect((await signIn(app, grok)).location).toBe("/notes");
    expect(app.db.user?.[0]).toMatchObject({ email: "ana@example.com", emailVerified: false });
    expect(await getConnectionId(app.auth, app.db.user?.[0].id)).toBe("con_grok");
  });

  test("an unverified email doesn't open someone else's account", async () => {
    const app = createApp();
    await signIn(app, claude);
    const { location, cookie } = await signIn(app, grok);
    expect(location).toContain("error=account_not_linked");
    expect(cookie).not.toContain("session_token");
    expect(app.db.account).toHaveLength(1);
  });

  test("someone without an email is refused, unless the app gives a placeholder", async () => {
    const person = { ...grok, email: null };
    const refused = createApp();
    expect((await signIn(refused, person)).location).toContain("error=email_not_found");
    expect(refused.db.user).toHaveLength(0);

    const app = createApp({
      mapProfileToUser: (profile) =>
        profile.email ? {} : { email: `${profile.id}@users.invalid`, emailVerified: false },
    });
    expect((await signIn(app, person)).location).toBe("/notes");
    expect(app.db.user?.[0]).toMatchObject({ email: "con_grok@users.invalid", emailVerified: false });
    expect(await getConnectionId(app.auth, app.db.user?.[0].id)).toBe("con_grok");
  });
});

describe("refused callbacks", () => {
  const expectNobody = (app: App, response: Response, error: string) => {
    expect(response.headers.get("location")).toContain(`error=${error}`);
    expect(cookiesOf(response)).not.toContain("session_token");
    expect(app.db.user).toHaveLength(0);
    expect(app.db.session).toHaveLength(0);
  };

  test("a wrong state", async () => {
    const app = createApp();
    const { url, cookie } = await start(app);
    const callback = server.approve(url, claude);
    callback.searchParams.set("state", "wrong");
    expectNobody(app, await finish(app, callback, cookie), "state_mismatch");
  });

  test("a good state in another browser", async () => {
    const app = createApp();
    const { url } = await start(app);
    expectNobody(app, await finish(app, server.approve(url, claude), ""), "state_mismatch");
  });

  test("a code from another sign-in, which PKCE stops", async () => {
    const app = createApp();
    const victim = await start(app);
    const stolen = server.approve(victim.url, claude).searchParams.get("code") as string;
    const attacker = await start(app);
    const callback = server.approve(attacker.url, grok);
    callback.searchParams.set("code", stolen);
    expectNobody(app, await finish(app, callback, attacker.cookie), "invalid_code");
  });

  test("a wrong client secret", async () => {
    const app = createApp({ clientSecret: "sec_wrong" });
    const { url, cookie } = await start(app);
    expectNobody(app, await finish(app, server.approve(url, claude), cookie), "invalid_code");
  });

  test("a person who declined", async () => {
    const app = createApp();
    const { url, cookie } = await start(app);
    const callback = server.approve(url, claude);
    callback.searchParams.delete("code");
    callback.searchParams.set("error", "access_denied");
    expectNobody(app, await finish(app, callback, cookie), "access_denied");
  });
});

describe("getConnectionId()", () => {
  const account = (accountId: string, updatedAt: string, providerId = "aiuth") => ({
    providerId,
    accountId,
    updatedAt: new Date(updatedAt),
  });
  const authWith = (accounts: ReturnType<typeof account>[]) => ({
    $context: Promise.resolve({ internalAdapter: { findAccounts: async () => accounts } }),
  });

  test("is null for someone who never used aiuth", async () => {
    const app = createApp();
    const { user } = await app.auth.api.signUpEmail({
      body: { email: "bo@example.com", password: "a-long-password", name: "Bo" },
    });
    expect(await getConnectionId(app.auth, user.id)).toBeNull();
  });

  test("returns the last connection used, of the sign-in that was asked for", async () => {
    const auth = authWith([
      account("con_old", "2026-01-01"),
      account("con_new", "2026-02-01"),
      account("con_codex", "2026-03-01", "aiuth-codex"),
    ]);
    expect(await getConnectionId(auth, "user")).toBe("con_new");
    expect(await getConnectionId(auth, "user", "aiuth-codex")).toBe("con_codex");
  });

  test("never searches without a user", async () => {
    const auth = authWith([account("con_someone", "2026-01-01")]);
    expect(await getConnectionId(auth, undefined as unknown as string)).toBeNull();
  });
});

test("aiuthClientOptions() has what the OpenAI SDK takes", () => {
  expect(aiuthClientOptions({ connectionId: "con_ana", clientSecret: "sec_a" })).toEqual({
    baseURL: "https://api.aiuth.dev/v1",
    apiKey: "sec_a",
    defaultHeaders: { "X-Connection-Id": "con_ana" },
  });
});
