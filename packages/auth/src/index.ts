import { stripe } from "@better-auth/stripe";
import type { Database } from "@oauth/db";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { genericOAuth, lastLoginMethod } from "better-auth/plugins";
import Stripe from "stripe";

import { PAID_PLANS } from "./plans";

export type AuthConfig = {
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  CORS_ORIGIN: string;
  /** Such as `.example.com`, when the website and this server are on different subdomains. */
  COOKIE_DOMAIN?: string;
};

export type SignInProvider = "claude" | "codex";

/** aiuth itself, used as the OAuth provider of its own console. */
export type AiuthClient = {
  clientId(provider: SignInProvider): string;
  /** Trades the code for the person's identity. Nothing else is kept after that. */
  identify(
    provider: SignInProvider,
    input: { code: string; codeVerifier?: string; redirectUri: string },
  ): Promise<{ subject: string; email: string | null; name: string }>;
};

export type StripeConfig = { client: Stripe; webhookSecret: string };

export const createStripe = (secretKey: string) => new Stripe(secretKey);

export const callbackPath = (provider: SignInProvider) => `/api/auth/callback/${provider}`;

export function createAuth(
  env: AuthConfig,
  database: Database,
  options: { aiuth: AiuthClient; stripe?: StripeConfig },
) {
  const { aiuth } = options;
  const webUrl = env.CORS_ORIGIN.replace(/\/+$/, "");

  const provider = (id: SignInProvider, name: string) => ({
    providerId: id,
    name,
    clientId: aiuth.clientId(id),
    authorizationUrl: `${webUrl}/connect`,
    // Goes straight to the provider instead of asking which one to use.
    authorizationUrlParams: { provider: id },
    getToken: async (data: { code: string; codeVerifier?: string; redirectURI: string }) => ({
      raw: await aiuth.identify(id, {
        code: data.code,
        codeVerifier: data.codeVerifier,
        redirectUri: data.redirectURI,
      }),
    }),
    getUserInfo: async (tokens: { raw?: Record<string, unknown> }) => {
      const person = tokens.raw as Awaited<ReturnType<AiuthClient["identify"]>> | undefined;
      if (!person?.email) return null;
      // Both providers confirm the address before the account can be used.
      return { id: person.subject, email: person.email, name: person.name, emailVerified: true };
    },
  });

  return betterAuth({
    appName: "aiuth",
    database: mongodbAdapter(database),
    trustedOrigins: [env.CORS_ORIGIN],
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    onAPIError: { errorURL: `${webUrl}/login` },
    account: {
      accountLinking: {
        // Claude and Codex with the same email are one aiuth account. Accounts from before, with
        // an unconfirmed email and a password, join too: passwords don't sign in anymore.
        trustedProviders: ["claude", "codex"],
        requireLocalEmailVerified: false,
      },
    },
    advanced: {
      ...(env.COOKIE_DOMAIN
        ? { crossSubDomainCookies: { enabled: true, domain: env.COOKIE_DOMAIN } }
        : {}),
      defaultCookieAttributes: {
        sameSite: "none",
        secure: true,
        httpOnly: true,
      },
    },
    plugins: [
      genericOAuth({ config: [provider("claude", "Claude"), provider("codex", "Codex")] }),
      lastLoginMethod(),
      ...(options.stripe
        ? [
            stripe({
              stripeClient: options.stripe.client,
              stripeWebhookSecret: options.stripe.webhookSecret,
              subscription: {
                enabled: true,
                plans: PAID_PLANS.map(({ id, lookupKey, apps, users }) => ({
                  name: id,
                  lookupKey,
                  limits: { apps, users },
                })),
              },
            }),
          ]
        : []),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type Session = Auth["$Infer"]["Session"];
