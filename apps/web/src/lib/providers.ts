import { ENV } from "@/env";

export type ProviderId = "claude" | "codex";

export const PROVIDERS: Record<ProviderId, { name: string; vendor: string }> = {
  claude: { name: "Claude", vendor: "Anthropic" },
  codex: { name: "Codex", vendor: "OpenAI" },
};

const ERRORS: Record<string, string> = {
  access_denied: "You didn't approve the sign-in, so nothing was connected.",
  attempt_expired: "This sign-in expired or was opened in another browser. Try again.",
  plan_not_enabled: "You signed in, but this account can't use its plan here.",
  cli_signed_out: "The sign-in didn't finish. Try again and approve it on the provider's page.",
  provider_not_allowed: "This provider isn't enabled for this app.",
  invalid_connection: "This connection doesn't belong to this app or was already revoked.",
  user_limit_reached:
    "This app has reached the number of users its plan allows. Contact the app's developer.",
  app_paused: "This app is paused. Contact the app's developer.",
  unable_to_get_user_info: "The provider didn't share a confirmed email, so we can't sign you in.",
};
export const explain = (code: string) =>
  ERRORS[code] ?? "The provider didn't finish the sign-in. Try again in a moment.";

/** The provider this browser last used on an app's sign-in page. Only a hint for the person. */
const LAST_USED = "aiuth.last-provider";
export const lastProvider = {
  get(): string | null {
    try {
      return localStorage.getItem(LAST_USED);
    } catch {
      return null;
    }
  },
  set(provider: ProviderId) {
    try {
      localStorage.setItem(LAST_USED, provider);
    } catch {}
  },
};

const SERVER = ENV.VITE_SERVER_URL.replace(/\/+$/, "");

/** Starts an isolated end-user sign-in for an app and leaves for the provider's official page. */
export async function startConnectFlow(
  params: {
    clientId: string;
    redirectUri?: string;
    state?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
    connectionId?: string;
  },
  provider: ProviderId,
  returnTo: string,
) {
  const response = await fetch(`${SERVER}/connect/start`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...params, provider, returnTo }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    url?: string;
    error?: { message?: string };
  };
  if (!response.ok || !body.url)
    throw new Error(body.error?.message ?? "The sign-in couldn't start. Try again.");
  location.assign(body.url);
}
