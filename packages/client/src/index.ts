/** Everything an app's back end needs to let people sign in with their own AI account. No dependencies. */

/** Claude and Codex are always available. The others depend on what your aiuth server has turned on. */
export type Provider =
  | ("claude" | "codex" | "antigravity" | "copilot" | "grok" | "kimi" | "qwen" | "minimax" | "mimo")
  | ("mistral" | "codebuddy" | "kiro" | "qoder" | "devin" | "droid" | "auggie" | "amp" | "deepseek")
  | ("opencode" | "cline" | "crush" | "hermes" | "ollama" | "pi" | "goose" | "llm")
  | ("openclaw" | "openhands" | "aider" | "continue" | "roo" | "plandex");

export type AgentLoginOptions = {
  /** Address of the kit's server, such as http://localhost:3000 */
  kitUrl: string;
  /** Address of the kit's web pages, such as http://localhost:3001 */
  kitWebUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type UserProfile = {
  /** Stable end-user ID for your app (same value as connectionId). */
  id: string;
  /** Provider's own user ID (OpenAI sub or Anthropic orgId). */
  providerUserId: string;
  email: string | null;
  /** Only Claude and Codex prove the email. When this is false, don't match accounts by it. */
  emailVerified: boolean;
  name: string;
  username: string | null;
  plan: string | null;
  provider: Provider;
};

export type Connection = {
  /** Reads this person's profile with `userinfo`. It can't call their AI. Keep it on the back end. */
  accessToken: string;
  expiresIn: number;
  provider: Provider;
  /** All providers that this person has connected. */
  providers: Provider[];
  /**
   * Stable ID derived from the person's AI identity in your app. Save it with the user:
   * with your client secret as the API key and this in X-Connection-Id, you reach their AI.
   */
  connectionId: string;
  /** Identity returned directly by the provider — just like Sign in with Google. */
  user: UserProfile;
};

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export function createAgentLogin(options: AgentLoginOptions) {
  const post = (path: string, body: Record<string, string>) =>
    fetch(`${options.kitUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...body,
        client_id: options.clientId,
        client_secret: options.clientSecret,
      }),
    });

  return {
    /**
     * Options for an OpenAI client that uses this person's AI: `new OpenAI(login.ai(connectionId))`.
     * They contain your client secret, so only use them on the back end.
     */
    ai: (connectionId: string) => ({
      baseURL: `${options.kitUrl}/v1`,
      apiKey: options.clientSecret,
      defaultHeaders: { "X-Connection-Id": connectionId },
    }),

    /**
     * Call on every click. Save `state` and `verifier` in the person's session.
     * No `userId` is required: identity comes straight from the provider.
     * Pass `connectionId` only to add another provider to the person signed in to this session.
     * Take it from your session or database, never from what the browser sends.
     */
    async start(startOptions?: { provider?: Provider; connectionId?: string }) {
      let linkToken: string | undefined;
      if (startOptions?.connectionId) {
        const response = await post("/oauth/link", { connection_id: startOptions.connectionId });
        if (!response.ok) throw new Error(`Link failed: ${response.status}`);
        linkToken = ((await response.json()) as { link_token: string }).link_token;
      }
      const state = random();
      const verifier = random();
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      const query = new URLSearchParams({
        client_id: options.clientId,
        redirect_uri: options.redirectUri,
        state,
        code_challenge: base64url(new Uint8Array(digest)),
        code_challenge_method: "S256",
        ...(startOptions?.provider ? { provider: startOptions.provider } : {}),
        ...(linkToken ? { link_token: linkToken } : {}),
      });
      return { url: `${options.kitWebUrl}/connect?${query}`, state, verifier };
    },

    /** Call in the redirect route. Returns null when the person declined. */
    async finish(
      callback: URL,
      saved: { state: string; verifier: string },
    ): Promise<Connection | null> {
      if (callback.searchParams.get("state") !== saved.state) throw new Error("state mismatch");
      if (callback.searchParams.has("error")) return null;
      const response = await post("/oauth/token", {
        grant_type: "authorization_code",
        code: callback.searchParams.get("code") ?? "",
        code_verifier: saved.verifier,
        redirect_uri: options.redirectUri,
      });
      if (!response.ok) throw new Error(`Code exchange failed: ${response.status}`);
      const body = (await response.json()) as {
        access_token: string;
        expires_in: number;
        provider: Provider;
        providers?: Provider[];
        connection_id: string;
        user: {
          id: string;
          provider_user_id: string;
          email: string | null;
          email_verified: boolean;
          name: string;
          username: string | null;
          plan: string | null;
          provider: Provider;
        };
      };
      return {
        accessToken: body.access_token,
        expiresIn: body.expires_in,
        provider: body.provider,
        providers: body.providers?.length ? body.providers : [body.provider],
        connectionId: body.connection_id,
        user: {
          id: body.user.id,
          providerUserId: body.user.provider_user_id,
          email: body.user.email,
          emailVerified: body.user.email_verified,
          name: body.user.name,
          username: body.user.username,
          plan: body.user.plan,
          provider: body.user.provider,
        },
      };
    },

    async userinfo(accessToken: string): Promise<UserProfile & { providers: Provider[] }> {
      const response = await fetch(`${options.kitUrl}/oauth/userinfo`, {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) throw new Error(`Userinfo failed: ${response.status}`);
      const body = (await response.json()) as {
        id: string;
        provider_user_id: string;
        email: string | null;
        email_verified: boolean;
        name: string;
        username: string | null;
        plan: string | null;
        provider: Provider;
        providers: Provider[];
      };
      return {
        id: body.id,
        providerUserId: body.provider_user_id,
        email: body.email,
        emailVerified: body.email_verified,
        name: body.name,
        username: body.username,
        plan: body.plan,
        provider: body.provider,
        providers: body.providers,
      };
    },

    async revoke(accessToken: string, provider?: Provider) {
      const response = await post("/oauth/revoke", {
        token: accessToken,
        ...(provider ? { provider } : {}),
      });
      if (!response.ok) throw new Error(`Revoke failed: ${response.status}`);
    },
  };
}
