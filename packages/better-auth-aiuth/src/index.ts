import type { GenericOAuthConfig, GenericOAuthUserInfo } from "better-auth/plugins/generic-oauth";

const HOSTED_URL = "https://api.aiuth.dev";
const DEFAULT_PROVIDER_ID = "aiuth";

const trimSlashes = (url: string) => url.replace(/\/+$/, "");

/** Claude and Codex are always available. The others depend on your aiuth server and your app's settings. */
export type AiuthProvider = "claude" | "codex" | (string & {});

/** What `mapProfileToUser` receives. */
export type AiuthProfile = GenericOAuthUserInfo & {
  /** The person's `connection_id` in your app. */
  id: string;
  /** Some providers don't share an email. */
  email: string | null;
  /** Only Claude and Codex prove whose email it is. */
  emailVerified: boolean;
  name: string;
  username: string | null;
  plan: string | null;
  provider: AiuthProvider;
  /** Every provider that this person has connected to your app. */
  providers: AiuthProvider[];
};

export type AiuthOptions<ID extends string = typeof DEFAULT_PROVIDER_ID> = Pick<
  GenericOAuthConfig,
  "redirectURI" | "disableImplicitSignUp" | "disableSignUp" | "overrideUserInfo"
> & {
  clientId: string;
  /** Also the key of the AI API, so it must stay on the server. */
  clientSecret: string;
  /** Address of the aiuth server, without `/v1`. Defaults to the hosted one, `https://api.aiuth.dev`. */
  baseURL?: string | undefined;
  /** Goes straight to this AI. Without it, people choose on aiuth's page. */
  provider?: AiuthProvider | undefined;
  /** Name of this sign-in in Better Auth, and the end of its callback address. Defaults to `aiuth`. */
  providerId?: ID | undefined;
  /** Changes what is saved in the user, such as a placeholder email for people who have none. */
  mapProfileToUser?:
    | ((
        profile: AiuthProfile,
      ) => ReturnType<NonNullable<GenericOAuthConfig["mapProfileToUser"]>>)
    | undefined;
};

/**
 * aiuth as a provider of Better Auth's `genericOAuth` plugin.
 *
 * @example
 * ```ts
 * export const auth = betterAuth({
 *   plugins: [
 *     genericOAuth({
 *       config: [
 *         aiuth({
 *           clientId: process.env.AIUTH_CLIENT_ID!,
 *           clientSecret: process.env.AIUTH_CLIENT_SECRET!,
 *         }),
 *       ],
 *     }),
 *   ],
 * });
 * ```
 */
export function aiuth<const ID extends string = typeof DEFAULT_PROVIDER_ID>(
  options: AiuthOptions<ID>,
): GenericOAuthConfig<ID> {
  const baseURL = trimSlashes(options.baseURL ?? HOSTED_URL);
  return {
    providerId: options.providerId ?? (DEFAULT_PROVIDER_ID as ID),
    name: "aiuth",
    clientId: options.clientId,
    clientSecret: options.clientSecret,
    authorizationUrl: `${baseURL}/oauth/authorize`,
    authorizationUrlParams: options.provider ? { provider: options.provider } : undefined,
    tokenUrl: `${baseURL}/oauth/token`,
    userInfoUrl: `${baseURL}/oauth/userinfo`,
    pkce: true,
    // The profile's id is the connection_id. Better Auth saves it as the account's accountId, and
    // that is where getConnectionId reads it.
    accountSubject: ({ profile }) => profile.id ?? "",
    mapProfileToUser: options.mapProfileToUser as GenericOAuthConfig["mapProfileToUser"],
    redirectURI: options.redirectURI,
    disableImplicitSignUp: options.disableImplicitSignUp,
    disableSignUp: options.disableSignUp,
    overrideUserInfo: options.overrideUserInfo,
  };
}

/** The part of a Better Auth instance that `getConnectionId` uses. */
export type AuthWithAccounts = {
  $context: Promise<{
    internalAdapter: {
      findAccounts(
        userId: string,
      ): Promise<{ providerId: string; accountId: string; updatedAt: Date }[]>;
    };
  }>;
};

/**
 * The `connection_id` of a user, or null when they never signed in with aiuth. Works without a
 * request too, such as in a background job. With several connections, returns the last one used.
 *
 * It doesn't check who is asking: pass the user ID from a session you have verified.
 */
export async function getConnectionId(
  auth: AuthWithAccounts,
  userId: string,
  providerId: string = DEFAULT_PROVIDER_ID,
): Promise<string | null> {
  // Some database adapters read an undefined filter as "any user".
  if (!userId) return null;
  const { internalAdapter } = await auth.$context;
  const accounts = (await internalAdapter.findAccounts(userId))
    .filter((account) => account.providerId === providerId)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return accounts[0]?.accountId ?? null;
}

/**
 * Options for an OpenAI client that uses this person's AI: `new OpenAI(aiuthClientOptions({ ... }))`.
 * They contain your client secret, so only use them on the server.
 */
export function aiuthClientOptions(options: {
  connectionId: string;
  clientSecret: string;
  /** The same as in `aiuth()`. */
  baseURL?: string | undefined;
}) {
  return {
    baseURL: `${trimSlashes(options.baseURL ?? HOSTED_URL)}/v1`,
    apiKey: options.clientSecret,
    defaultHeaders: { "X-Connection-Id": options.connectionId },
  };
}
