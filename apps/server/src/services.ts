import { type AiuthClient, callbackPath, createAuth, createStripe } from "@oauth/auth";
import { type Billing, createBilling } from "@oauth/auth/billing";
import { createDb } from "@oauth/db";
import { createKit, type Kit } from "@oauth/gateway";
import { CATALOG, isProviderId, type ProviderId } from "@oauth/gateway/catalog";

import { ENV } from "./env.server";

export const PORT = Number(process.env.PORT ?? 3000);

export const db = await createDb(ENV);

const trim = (url: string) => url.replace(/\/+$/, "");
const publicUrl = trim(ENV.BETTER_AUTH_URL);

const extraProviders = (ENV.SANDBOX_PROVIDERS ?? "").split(/[\s,]+/).filter((name): name is ProviderId => {
  if (!name) return false;
  if (!isProviderId(name)) throw new Error(`SANDBOX_PROVIDERS has a provider that doesn't exist: ${name}`);
  if (CATALOG[name].stage === "preview")
    console.warn(`${name} is a preview: check it with your own account first (bun run provider:check ${name}).`);
  return true;
});

export const kit: Kit = createKit({
  appName: ENV.KIT_NAME,
  publicUrl,
  webUrl: trim(ENV.CORS_ORIGIN),
  vaultKey: ENV.VAULT_KEY,
  sandbox: { driver: ENV.SANDBOX_DRIVER, image: ENV.SANDBOX_IMAGE, prefix: ENV.SANDBOX_PREFIX, idleMinutes: 10 },
  extraProviders,
  limits: async (ownerId) => (await billing.get(ownerId)).plan,
});

// The console signs people in with aiuth itself. One client per provider, so that the answer of
// one can't arrive at the callback of the other.
const consoleApp = (id: "claude" | "codex") =>
  kit.ensureSystemApp(`console_${id}`, {
    name: ENV.KIT_NAME,
    redirectUri: `${publicUrl}${callbackPath(id)}`,
    provider: id,
  });
const consoleApps = { claude: await consoleApp("claude"), codex: await consoleApp("codex") };

const aiuth: AiuthClient = {
  clientId: (id) => consoleApps[id].clientId,
  async identify(id, { code, codeVerifier, redirectUri }) {
    const app = consoleApps[id];
    const { connection_id, user } = await kit.exchangeCode({ ...app, code, codeVerifier, redirectUri });
    // Signing in only needs to know who the person is, so their AI login is deleted right away.
    void kit
      .revokeToken(app.clientId, app.clientSecret, { connectionId: connection_id })
      .catch((error) => console.error("console sign-in cleanup failed", error));
    return {
      // Claude only tells us the organization, which teammates share. The email is the person.
      subject: id === "claude" ? (user.email ?? "") : user.provider_user_id,
      email: user.email,
      name: user.name,
    };
  },
};

const stripe =
  ENV.STRIPE_SECRET_KEY && ENV.STRIPE_WEBHOOK_SECRET
    ? { client: createStripe(ENV.STRIPE_SECRET_KEY), webhookSecret: ENV.STRIPE_WEBHOOK_SECRET }
    : undefined;

export const auth = createAuth(ENV, db, { aiuth, stripe });
export const billing: Billing = createBilling(auth, Boolean(stripe));
