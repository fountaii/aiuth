import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createDb, type Database } from "@oauth/db";
import mongoose from "mongoose";
import Stripe from "stripe";

import { createBilling } from "../src/billing";
import { type Auth, createAuth } from "../src/index";
import { PLANS } from "../src/plans";

const server = "http://localhost:3000";
const web = "http://localhost:3001";
const webhookSecret = "whsec_test";
const stripeClient = new Stripe("sk_test_unused");

let db: Database;
let auth: Auth;
const person = { subject: "ana@example.com", email: "ana@example.com" as string | null, name: "Ana" };
const seen: { code: string; codeVerifier?: string; redirectUri: string }[] = [];

beforeAll(async () => {
  db = await createDb({
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ??
      `mongodb://root:password@localhost:27018/oauth_auth_test_${process.pid}?authSource=admin`,
  });
  auth = createAuth(
    { BETTER_AUTH_URL: server, BETTER_AUTH_SECRET: "x".repeat(40), CORS_ORIGIN: web },
    db,
    {
      aiuth: {
        clientId: (id) => `app_system_console_${id}`,
        identify: async (_id, input) => {
          seen.push(input);
          return { ...person };
        },
      },
      stripe: { client: stripeClient, webhookSecret },
    },
  );
});

afterAll(async () => {
  await db.dropDatabase();
  await mongoose.disconnect();
});

const cookiesOf = (response: Response) =>
  response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");

async function signIn(provider: "claude" | "codex") {
  const started = await auth.handler(
    new Request(`${server}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: web },
      body: JSON.stringify({
        provider,
        callbackURL: `${web}/dashboard`,
        errorCallbackURL: `${web}/login`,
      }),
    }),
  );
  expect(started.status).toBe(200);
  const authorize = new URL(((await started.json()) as { url: string }).url);
  const callback = new URL(authorize.searchParams.get("redirect_uri") as string);
  callback.searchParams.set("code", "the-code");
  callback.searchParams.set("state", authorize.searchParams.get("state") as string);
  const finished = await auth.handler(
    new Request(callback.toString(), { headers: { cookie: cookiesOf(started) } }),
  );
  return { authorize, finished };
}

describe("console sign-in", () => {
  test("goes through aiuth's own /connect page and remembers the last method", async () => {
    const { authorize, finished } = await signIn("claude");
    expect(authorize.origin + authorize.pathname).toBe(`${web}/connect`);
    expect(Object.fromEntries(authorize.searchParams)).toMatchObject({
      client_id: "app_system_console_claude",
      provider: "claude",
      redirect_uri: `${server}/api/auth/callback/claude`,
      code_challenge_method: "S256",
    });
    expect(seen.at(-1)?.codeVerifier).toBeTruthy();
    expect(finished.headers.get("location")).toBe(`${web}/dashboard`);
    expect(cookiesOf(finished)).toContain("last_used_login_method=claude");

    const session = await auth.api.getSession({ headers: new Headers({ cookie: cookiesOf(finished) }) });
    expect(session?.user).toMatchObject({ email: "ana@example.com", name: "Ana" });
  });

  test("Codex with the same email is the same account, also for an old password account", async () => {
    const { finished } = await signIn("codex");
    expect(finished.headers.get("location")).toBe(`${web}/dashboard`);
    expect(await db.collection("user").countDocuments()).toBe(1);

    await db.collection("user").insertOne({
      name: "Old",
      email: "old@example.com",
      emailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    Object.assign(person, { subject: "old@example.com", email: "old@example.com" });
    expect((await signIn("claude")).finished.headers.get("location")).toBe(`${web}/dashboard`);
    expect(await db.collection("user").countDocuments()).toBe(2);
  });

  test("needs an email, keeps no provider token, and has no password sign-in", async () => {
    Object.assign(person, { subject: "", email: null });
    const { finished } = await signIn("claude");
    expect(finished.headers.get("location")).toStartWith(`${web}/login?error=`);

    for (const account of await db.collection("account").find().toArray()) {
      expect(account.accessToken ?? null).toBeNull();
      expect(JSON.stringify(account)).not.toContain("raw");
    }
    const password = await auth.handler(
      new Request(`${server}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: web },
        body: JSON.stringify({ email: "x@example.com", password: "password123", name: "X" }),
      }),
    );
    expect(password.ok).toBe(false);
  });
});

describe("billing", () => {
  const send = async (type: string, object: object, secret = webhookSecret) => {
    const payload = JSON.stringify({ id: "evt_1", object: "event", type, data: { object } });
    return auth.handler(
      new Request(`${server}/api/auth/stripe/webhook`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": await stripeClient.webhooks.generateTestHeaderStringAsync({ payload, secret }),
        },
        body: payload,
      }),
    );
  };
  const subscription = (plan: "pro" | "scale", extra: object = {}) => ({
    id: "sub_1",
    customer: "cus_1",
    status: "active",
    metadata: {},
    cancel_at_period_end: false,
    items: {
      data: [
        {
          id: "si_1",
          quantity: 1,
          current_period_start: 1_798_000_000,
          current_period_end: 1_800_600_000,
          price: { id: `price_${plan}`, lookup_key: PLANS[plan].lookupKey, recurring: { interval: "month" } },
        },
      ],
    },
    ...extra,
  });

  test("Stripe webhooks move an account from Free to Pro to Scale and back", async () => {
    const user = await db.collection("user").findOne({ email: "ana@example.com" });
    const userId = String(user?._id);
    await db.collection("user").updateOne({ _id: user?._id }, { $set: { stripeCustomerId: "cus_1" } });
    const billing = createBilling(auth, true);
    expect((await billing.get(userId)).plan.id).toBe("free");

    expect((await send("customer.subscription.created", subscription("pro"), "whsec_wrong")).ok).toBe(false);
    expect((await billing.get(userId)).plan.id).toBe("free");

    expect((await send("customer.subscription.created", subscription("pro"))).ok).toBe(true);
    expect(await billing.get(userId)).toMatchObject({ plan: PLANS.pro, status: "active", stripeSubscriptionId: "sub_1" });

    await send("customer.subscription.updated", subscription("scale", { cancel_at_period_end: true }));
    expect(await billing.get(userId)).toMatchObject({ plan: PLANS.scale, cancelAtPeriodEnd: true });
    await send("customer.subscription.updated", subscription("scale", { status: "past_due" }));
    expect((await billing.get(userId)).plan.id).toBe("scale");

    await send("customer.subscription.deleted", subscription("scale", { status: "canceled" }));
    expect((await billing.get(userId)).plan.id).toBe("free");
    expect((await createBilling(auth, false).get(userId)).plan.id).toBe("free");
  });
});
