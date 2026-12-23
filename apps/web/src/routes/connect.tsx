import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AppWindow, Check, Copy } from "lucide-react";
import { type FormEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import z from "zod";

import { ConnectShell } from "@/components/connect-shell";
import { ProviderButton, ProviderLogo } from "@/components/provider-button";
import { copyText, openProviderWindow } from "@/lib/browser";
import {
  ConnectFlowError,
  type ConnectStep,
  PROVIDERS,
  type ProviderId,
  cancelConnectFlow,
  explain,
  isProviderId,
  lastProvider,
  pollConnectStatus,
  startConnectFlow,
  submitConnectCode,
} from "@/lib/providers";
import { trpc, trpcClient } from "@/utils/trpc";

const text = z.coerce.string().optional().catch(undefined);

type RemoteStep = {
  provider: ProviderId;
  step: Exclude<ConnectStep, { kind: "redirect" }>;
};

/** More than this, and full buttons would push everything else off the page. */
const FEW = 5;

export const Route = createFileRoute("/connect")({
  validateSearch: z.object({
    client_id: z.coerce.string().catch(""),
    redirect_uri: text,
    state: text,
    code_challenge: text,
    code_challenge_method: text,
    link_token: text,
    connection_id: text,
    provider: text,
    error: z.string().optional().catch(undefined),
  }),
  component: Connect,
});

function Connect() {
  const search = Route.useSearch();
  const params = {
    clientId: search.client_id,
    redirectUri: search.redirect_uri,
    state: search.state,
    codeChallenge: search.code_challenge,
    codeChallengeMethod: search.code_challenge_method,
    linkToken: search.link_token,
    connectionId: search.connection_id,
  };
  const info = useQuery({ ...trpc.connect.info.queryOptions(params), retry: false });
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState(search.error ? explain(search.error) : "");
  const [remote, setRemote] = useState<RemoteStep | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeExpired, setCodeExpired] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deviceError, setDeviceError] = useState("");
  const [copied, setCopied] = useState(false);
  const [opened, setOpened] = useState(false);
  const autoStarted = useRef(false);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const popup = useRef<Window | null>(null);
  const last = lastProvider.get();

  const returnTo = () => {
    const url = new URL(location.href);
    url.searchParams.delete("error");
    url.searchParams.delete("provider");
    return url.pathname + url.search;
  };

  const closePopup = () => {
    popup.current?.close();
    popup.current = null;
  };

  const launch = async (providerId: ProviderId) => {
    closePopup();
    setBusy(providerId);
    setError("");
    setRemote(null);
    setCodeInput("");
    setCodeError("");
    setCodeExpired(false);
    setSubmitting(false);
    setDeviceError("");
    setCopied(false);
    setOpened(false);
    try {
      const step = await startConnectFlow(params, providerId, returnTo());
      if (!info.data?.console) lastProvider.set(providerId);
      if (step.kind === "redirect") {
        location.assign(step.url);
        return;
      }
      setBusy("");
      setRemote({ provider: providerId, step });
      // Works while the browser still counts the click. If not, opening the provider copies it.
      if (step.kind === "device") void copyCode(step.userCode);
    } catch (cause) {
      setBusy("");
      setError(cause instanceof Error ? cause.message : "Something failed. Try again.");
    }
  };

  const cancelAndGoBack = async () => {
    closePopup();
    setBusy("deny");
    setError("");
    try {
      await cancelConnectFlow();
      const { url } = await trpcClient.connect.deny.mutate(params);
      location.assign(url);
    } catch (cause) {
      setBusy("");
      setError(cause instanceof Error ? cause.message : "Something failed. Try again.");
    }
  };

  const switchProvider = () => {
    closePopup();
    void cancelConnectFlow();
    setRemote(null);
    setCodeInput("");
    setCodeError("");
    setCodeExpired(false);
    setDeviceError("");
    setError("");
  };

  const copyCode = async (value: string) => setCopied(await copyText(value));

  const openProvider = (event: MouseEvent) => {
    if (!remote) return;
    if (remote.step.kind === "device") void copyCode(remote.step.userCode);
    setOpened(true);
    // Let people who ask for a tab have one.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (popup.current && !popup.current.closed) {
      event.preventDefault();
      popup.current.focus();
      return;
    }
    popup.current = openProviderWindow(remote.step.url);
    // If the browser blocks the window, the link still opens a tab.
    if (popup.current) event.preventDefault();
  };

  // Supports direct buttons like `/connect?client_id=app_...&provider=claude`.
  useEffect(() => {
    if (autoStarted.current || search.error || !search.provider || !info.data) return;
    if (!isProviderId(search.provider) || !info.data.providers.includes(search.provider)) return;
    autoStarted.current = true;
    void launch(search.provider);
  }, [info.data, search.provider, search.error]);

  // Asks the server while the person approves in the other window.
  useEffect(() => {
    if ((remote?.step.kind !== "device" && remote?.step.kind !== "link") || deviceError) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const result = await pollConnectStatus();
      if (stopped) return;
      if (result.status === "ready") {
        closePopup();
        setBusy(remote.provider);
        location.assign(result.url);
        return;
      }
      if (result.status === "failed") {
        setDeviceError(result.message);
        return;
      }
      timer = setTimeout(() => void tick(), 1500);
    };
    timer = setTimeout(() => void tick(), 1500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [remote, deviceError]);

  // Refocus the paste box when returning from the provider's page so Ctrl+V works right away.
  useEffect(() => {
    if ((remote?.step.kind !== "code" && remote?.step.kind !== "key") || !opened) return;
    const onFocus = () => codeInputRef.current?.focus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [remote, opened]);

  const handleSubmitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (!remote || submitting || codeExpired) return;
    const value = codeInput.trim();
    if (!value) {
      setCodeError(
        remote.step.kind === "key"
          ? "Paste your API key."
          : `Paste the code shown on ${PROVIDERS[remote.provider].name}’s page.`,
      );
      return;
    }
    setSubmitting(true);
    setCodeError("");
    try {
      const { url } = await submitConnectCode(value);
      closePopup();
      setBusy(remote.provider);
      location.assign(url);
    } catch (cause) {
      setSubmitting(false);
      if (cause instanceof ConnectFlowError) {
        setCodeError(cause.message);
        if (cause.code !== "invalid_code_format" && cause.code !== "already_submitting")
          setCodeExpired(true);
      } else {
        setCodeError(cause instanceof Error ? cause.message : "That code wasn't accepted.");
      }
    }
  };

  if (info.isError)
    return (
      <ConnectShell>
        <h1>This request isn’t valid.</h1>
        <p className="connect-to">{info.error.message} Go back to the app and try again.</p>
      </ConnectShell>
    );
  if (!info.data)
    return (
      <ConnectShell>
        <p className="msg" role="status">
          Checking the request…
        </p>
      </ConnectShell>
    );

  const { appName, returnsTo, providers, connectedProviders } = info.data;

  if (busy && busy !== "deny") {
    const id = busy as ProviderId;
    const { name, vendor } = PROVIDERS[id];
    return (
      <ConnectShell appName={appName} providers={[id]} progress={remote ? 1 : 0.25} waiting>
        <div role="status">
          <h1>{remote ? `Finishing ${name} sign-in…` : `Opening ${name}…`}</h1>
          <p className="connect-to">
            {remote
              ? `Connecting your ${name} account and returning to ${returnsTo}.`
              : `In a few seconds you’ll approve the sign-in on ${vendor}’s official page.`}
          </p>
        </div>
      </ConnectShell>
    );
  }

  const leave = (
    <button type="button" disabled={Boolean(busy)} onClick={() => void cancelAndGoBack()}>
      Cancel and go back
    </button>
  );

  if (remote) {
    const { provider, step } = remote;
    const { name, vendor, account } = PROVIDERS[provider];
    const key = "key" in PROVIDERS[provider] ? (PROVIDERS[provider] as { key: { from: string; hint: string } }).key : undefined;
    const isDevice = step.kind === "device";
    const isKey = step.kind === "key";
    // What people read at the top of the page that opens.
    const site = key?.from ?? (provider === "codex" ? vendor : provider === "claude" ? name : account);
    const openLabel = isKey
      ? `Create a key at ${site}`
      : isDevice && !copied
        ? `Copy code and open ${site}`
        : `Open ${site}`;
    const openLink = (
      <a
        href={step.url}
        target="_blank"
        rel="noopener noreferrer"
        className={opened ? "btn ghost" : `provider is-${provider}`}
        onClick={openProvider}
      >
        {!opened && <ProviderLogo id={provider} />}
        <span className={opened ? undefined : "provider-name"}>
          {opened ? `Open ${site} again` : openLabel}
        </span>
        <AppWindow size={18} aria-hidden="true" />
      </a>
    );
    const failed = deviceError && (
      <>
        <p className="msg bad" role="alert">
          {deviceError}
        </p>
        <button type="button" className="btn" onClick={() => void launch(provider)}>
          {isDevice ? "Get a new code" : "Get a new link"}
        </button>
      </>
    );
    return (
      <ConnectShell
        appName={appName}
        providers={[provider]}
        progress={opened ? 0.75 : 0.5}
        waiting={opened && !deviceError && !codeExpired}
      >
        <h1>Sign in with {name}</h1>
        <p className="connect-to">
          to continue to <b>{appName}</b>
          {isKey && ` with your ${account} account`}
        </p>
        {step.kind === "device" ? (
          <div className="connect-steps">
            <div className="device">
              <span id="device-label">Your one-time code</span>
              <code data-testid="device-code" aria-labelledby="device-label">
                {step.userCode}
              </code>
              <button type="button" onClick={() => void copyCode(step.userCode)}>
                {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                <span aria-live="polite">{copied ? "Copied" : "Copy code"}</span>
              </button>
            </div>
            {failed || (
              <>
                {openLink}
                <p className="fine" role="status">
                  {opened
                    ? `Waiting for your approval. Paste the code in ${site}’s window, or check that it shows the same one, and this page continues by itself.`
                    : `The window that opens asks for this code, or shows it. Only use it if you started this sign-in from ${appName}.`}
                </p>
              </>
            )}
          </div>
        ) : step.kind === "link" ? (
          <div className="connect-steps">
            {failed || (
              <>
                {openLink}
                <p className="fine" role="status">
                  {opened
                    ? `Waiting for your approval in ${site}’s window. This page continues by itself.`
                    : `Sign in and approve in the window that opens. Only do it if you started this sign-in from ${appName}.`}
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="connect-steps">
            {!codeExpired && openLink}
            <form onSubmit={(event) => void handleSubmitCode(event)}>
              <label className="field" htmlFor="provider-code">
                <span>{isKey ? `Your ${account} API key` : `Code from ${site}`}</span>
                <input
                  id="provider-code"
                  ref={codeInputRef}
                  type={isKey ? "password" : "text"}
                  value={codeInput}
                  onChange={(event) => {
                    setCodeInput(event.target.value);
                    if (codeError && !codeExpired) setCodeError("");
                  }}
                  placeholder="Paste it here"
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={submitting || codeExpired}
                  aria-invalid={Boolean(codeError)}
                  aria-describedby="provider-code-help"
                />
              </label>
              {codeError ? (
                <p className="msg bad" role="alert" id="provider-code-help">
                  {codeError}
                </p>
              ) : (
                <p className="fine" id="provider-code-help">
                  {key ? (
                    <>
                      {key.hint}. It stays in your private container, and {appName} never sees it.
                      What the app uses counts toward that account.
                    </>
                  ) : provider === "claude" ? (
                    <>
                      In the window that opens, choose Authorize and then Copy Code. Paste all of it,
                      including the <code>#</code> in the middle.
                    </>
                  ) : (
                    <>
                      Approve in the window that opens. It ends with a code: copy all of it and paste
                      it here.
                    </>
                  )}
                </p>
              )}
              {codeExpired ? (
                <button type="button" className="btn" onClick={() => void launch(provider)}>
                  {isKey ? "Start again" : "Get a new link"}
                </button>
              ) : (
                <button
                  type="submit"
                  className={opened || codeInput ? "btn" : "btn ghost"}
                  disabled={submitting || !codeInput.trim()}
                >
                  {submitting ? (isKey ? "Checking the key…" : "Verifying code…") : "Continue"}
                </button>
              )}
            </form>
          </div>
        )}
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
        <div className="connect-exits">
          {providers.length > 1 && (
            <button type="button" onClick={switchProvider}>
              Use another provider
            </button>
          )}
          {leave}
        </div>
      </ConnectShell>
    );
  }

  const many = providers.length > FEW;
  // The one this person used is the one they want again.
  const ordered = [...providers].sort((a, b) => Number(b === last) - Number(a === last));

  return (
    <ConnectShell appName={appName} providers={ordered}>
      <h1>Sign in to {appName}</h1>
      <p className="connect-to">
        with your own AI account, then return to <b>{returnsTo}</b>
      </p>
      <div className="connect-steps">
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
        {providers.length === 0 ? (
          <p className="msg bad" role="alert">
            No provider is available right now. Try again later.
          </p>
        ) : (
          <div className={many ? "providers is-many" : "providers"}>
            {(many ? ordered : providers).map((id, index) => (
              <ProviderButton
                key={id}
                id={id}
                short={many && !(index === 0 && last === id)}
                lastUsed={last === id}
                tag={connectedProviders.includes(id) ? "Connected" : undefined}
                disabled={Boolean(busy)}
                onClick={() => void launch(id)}
              />
            ))}
          </div>
        )}
        <div className="connect-about">
          {info.data.console ? (
            <p>
              aiuth reads your name, email and provider user ID, then deletes the provider sign-in.
            </p>
          ) : (
            <>
              <p>
                {connectedProviders.length > 0
                  ? `Already connected: ${connectedProviders
                      .map((id) => PROVIDERS[id].name)
                      .join(", ")}. The new provider joins the same connection.`
                  : `${appName} will get your name, email and plan, and can send requests to your AI account. They count toward your own usage limits.`}
              </p>
              <p>
                Your provider sign-in stays in a private container and is deleted when you
                disconnect. The app never sees your password.
              </p>
            </>
          )}
          <p>
            By continuing you agree to the{" "}
            <Link to="/terms" target="_blank">
              Terms of Use
            </Link>{" "}
            and{" "}
            <Link to="/privacy" target="_blank">
              Privacy Policy
            </Link>{" "}
            of aiuth.
          </p>
        </div>
      </div>
      <div className="connect-exits">{leave}</div>
    </ConnectShell>
  );
}
