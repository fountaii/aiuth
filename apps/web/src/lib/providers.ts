import { CATALOG, DEFAULT_PROVIDERS, PROVIDER_IDS, type ProviderId, isProviderId } from "@oauth/gateway/catalog";

import { ENV } from "@/env";

export { CATALOG as PROVIDERS, PROVIDER_IDS, DEFAULT_PROVIDERS, isProviderId };
export type { ProviderId };

/** What to tell people about how well a provider works. */
export function statusOf(id: ProviderId): "Available" | "Preview" | "Retired by its makers" {
  const provider = CATALOG[id];
  if ("retired" in provider) return "Retired by its makers";
  return provider.stage === "preview" ? "Preview" : "Available";
}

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

export type ConnectStep =
  | { kind: "redirect"; url: string }
  | { kind: "code"; url: string }
  | { kind: "device"; url: string; userCode: string }
  | { kind: "link"; url: string }
  | { kind: "key"; url: string };

export type ConnectStatus =
  | { status: "pending" }
  | { status: "ready"; url: string }
  | { status: "failed"; message: string };

export class ConnectFlowError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Starts an isolated end-user sign-in for an app and returns what the person does next. */
export async function startConnectFlow(
  params: {
    clientId: string;
    redirectUri?: string;
    state?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
    linkToken?: string;
    connectionId?: string;
  },
  provider: ProviderId,
  returnTo: string,
): Promise<ConnectStep> {
  const response = await fetch(`${SERVER}/connect/start`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...params, provider, returnTo }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    kind?: ConnectStep["kind"];
    url?: string;
    userCode?: string;
    error?: { code?: string; message?: string };
  };
  if (!response.ok || !body.url)
    throw new ConnectFlowError(
      body.error?.code ?? "start_failed",
      body.error?.message ?? "The sign-in couldn't start. Try again.",
    );
  if (body.kind === "code" || body.kind === "link" || body.kind === "key")
    return { kind: body.kind, url: body.url };
  if (body.kind === "device" && body.userCode)
    return { kind: "device", url: body.url, userCode: body.userCode };
  return { kind: "redirect", url: body.url };
}

/** Asks whether the person already approved on the provider's page. */
export async function pollConnectStatus(): Promise<ConnectStatus> {
  try {
    const response = await fetch(`${SERVER}/connect/status`, {
      method: "GET",
      credentials: "include",
    });
    const body = (await response.json().catch(() => ({}))) as Partial<ConnectStatus>;
    if (!response.ok || !body.status)
      return { status: "failed", message: "Lost contact with the server. Try again." };
    if (body.status === "ready" && body.url) return { status: "ready", url: body.url };
    if (body.status === "failed")
      return { status: "failed", message: body.message ?? "This sign-in expired. Start again." };
    return { status: "pending" };
  } catch {
    // Brief offline/tab-switch hiccups shouldn't abort device-code polling.
    return { status: "pending" };
  }
}

/** Sends what the person pasted, a code or an API key, to the waiting CLI. */
export async function submitConnectCode(code: string): Promise<{ url: string }> {
  const response = await fetch(`${SERVER}/connect/code`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    url?: string;
    error?: { code?: string; message?: string };
  };
  if (!response.ok || !body.url)
    throw new ConnectFlowError(
      body.error?.code ?? "invalid_code",
      body.error?.message ?? "That code wasn't accepted. Try again.",
    );
  return { url: body.url };
}

/** Cancels a pending remote sign-in so its temporary container is removed immediately. */
export async function cancelConnectFlow(): Promise<void> {
  await fetch(`${SERVER}/connect/cancel`, {
    method: "POST",
    credentials: "include",
  }).catch(() => {});
}
