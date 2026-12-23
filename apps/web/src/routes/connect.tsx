import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Check, Copy, ExternalLink } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import z from "zod";

import Footer from "@/components/footer";
import { ProviderButton, ProviderLogo } from "@/components/provider-button";
import {
  ConnectFlowError,
  type ConnectStep,
  PROVIDERS,
  type ProviderId,
  cancelConnectFlow,
  explain,
  lastProvider,
  pollConnectStatus,
  startConnectFlow,
  submitConnectCode,
} from "@/lib/providers";
import { trpc, trpcClient } from "@/utils/trpc";

const text = z.coerce.string().optional().catch(undefined);

type RemoteStep = {
  provider: ProviderId;
  step: Extract<ConnectStep, { kind: "code" | "device" }>;
};

export const Route = createFileRoute("/connect")({
  validateSearch: z.object({
    client_id: z.coerce.string().catch(""),
    redirect_uri: text,
    state: text,
    code_challenge: text,
    code_challenge_method: text,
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
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const last = lastProvider.get();

  const returnTo = () => {
    const url = new URL(location.href);
    url.searchParams.delete("error");
    url.searchParams.delete("provider");
    return url.pathname + url.search;
  };

  const launch = async (providerId: ProviderId) => {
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
    } catch (cause) {
      setBusy("");
      setError(cause instanceof Error ? cause.message : "Something failed. Try again.");
    }
  };

  const cancelAndGoBack = async () => {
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
    void cancelConnectFlow();
    setRemote(null);
    setCodeInput("");
    setCodeError("");
    setCodeExpired(false);
    setDeviceError("");
    setError("");
  };

  const copyCode = (value: string) => {
    void navigator.clipboard?.writeText(value).catch(() => {});
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  // Supports direct buttons like `/connect?client_id=app_...&provider=claude`.
  useEffect(() => {
    if (autoStarted.current || search.error || !search.provider || !info.data) return;
    if (!info.data.providers.includes(search.provider as ProviderId)) return;
    autoStarted.current = true;
    void launch(search.provider as ProviderId);
  }, [info.data, search.provider, search.error]);

  // Polls the server while the person finishes Codex device-code approval in another tab.
  useEffect(() => {
    if (remote?.step.kind !== "device" || deviceError) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const result = await pollConnectStatus();
      if (stopped) return;
      if (result.status === "ready") {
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

  // Refocus the paste box when returning from Claude's page so Ctrl+V works right away.
  useEffect(() => {
    if (remote?.step.kind !== "code" || !opened) return;
    const onFocus = () => codeInputRef.current?.focus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [remote, opened]);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const handleSubmitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (!remote || remote.step.kind !== "code" || submitting || codeExpired) return;
    const value = codeInput.trim();
    if (!value) {
      setCodeError("Paste the code shown on Claude's page.");
      return;
    }
    setSubmitting(true);
    setCodeError("");
    try {
      const { url } = await submitConnectCode(value);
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
      <main className="solo">
        <div>
          <h1>This request isn’t valid.</h1>
          <p>{info.error.message} Go back to the app and try again.</p>
        </div>
      </main>
    );
  if (!info.data)
    return (
      <main className="solo">
        <p className="msg" role="status">
          Checking the request…
        </p>
      </main>
    );

  if (busy && busy !== "deny") {
    const label = PROVIDERS[busy as ProviderId]?.name ?? busy;
    return (
      <main className="solo">
        <div>
          <h1>{remote ? `Finishing ${label} sign-in…` : `Opening ${label}…`}</h1>
          <p>
            {remote
              ? `Connecting your ${label} account and returning to ${info.data.returnsTo}.`
              : `In a few seconds you’ll approve ${info.data.appName} on ${PROVIDERS[busy as ProviderId]?.vendor}’s official page.`}
          </p>
        </div>
      </main>
    );
  }

  if (remote) {
    const meta = PROVIDERS[remote.provider];
    return (
      <>
        <main className="solo">
          <div>
            <h1>Finish signing in with {meta.name}</h1>
            <p>
              {remote.step.kind === "device"
                ? `Approve ${info.data.appName} on ${meta.vendor}’s official page with this one-time code, then you’ll return to ${info.data.returnsTo} automatically.`
                : `Approve ${info.data.appName} on ${meta.vendor}’s official page, then paste the code it gives you below.`}
            </p>
            <div className="stack">
              {remote.step.kind === "device" ? (
                <div className="remote-card">
                  <div className="remote-step">
                    <span className="remote-step-label">
                      <span className="remote-num">1</span>
                      Copy your one-time code
                    </span>
                    <div className="device-code-row">
                      <code className="device-code" data-testid="device-code">
                        {remote.step.userCode}
                      </code>
                      <button
                        type="button"
                        className="btn ghost small remote-copy"
                        onClick={() => copyCode(remote.step.kind === "device" ? remote.step.userCode : "")}
                      >
                        {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                        {copied ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </div>
                  <div className="remote-step">
                    <span className="remote-step-label">
                      <span className="remote-num">2</span>
                      Open {meta.vendor} and enter the code
                    </span>
                    <a
                      href={remote.step.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="provider is-codex"
                      onClick={() => copyCode(remote.step.kind === "device" ? remote.step.userCode : "")}
                    >
                      <ProviderLogo id="codex" />
                      <span className="provider-name">Copy code &amp; open {meta.vendor}</span>
                      <ExternalLink size={18} aria-hidden="true" />
                    </a>
                  </div>
                  {deviceError ? (
                    <div className="remote-step">
                      <p className="msg bad" role="alert">
                        {deviceError}
                      </p>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void launch(remote.provider)}
                      >
                        Get a new code
                      </button>
                    </div>
                  ) : (
                    <p className="remote-wait" role="status">
                      <span className="remote-dot" aria-hidden="true" />
                      Waiting for approval on {meta.vendor}…
                    </p>
                  )}
                </div>
              ) : (
                <div className="remote-card">
                  <div className="remote-step">
                    <span className="remote-step-label">
                      <span className="remote-num">1</span>
                      Approve on {meta.vendor}’s page
                    </span>
                    <a
                      href={remote.step.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="provider is-claude"
                      onClick={() => setOpened(true)}
                    >
                      <ProviderLogo id="claude" />
                      <span className="provider-name">Open {meta.name}</span>
                      <ExternalLink size={18} aria-hidden="true" />
                    </a>
                  </div>
                  <form className="remote-form" onSubmit={(event) => void handleSubmitCode(event)}>
                    <label className="field" htmlFor="claude-auth-code">
                      <span className="remote-step-label">
                        <span className="remote-num">2</span>
                        Paste the authentication code
                      </span>
                      <input
                        id="claude-auth-code"
                        ref={codeInputRef}
                        type="text"
                        value={codeInput}
                        onChange={(event) => {
                          setCodeInput(event.target.value);
                          if (codeError && !codeExpired) setCodeError("");
                        }}
                        placeholder="Paste code from Claude (includes #)"
                        autoComplete="off"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                        disabled={submitting || codeExpired}
                        aria-invalid={Boolean(codeError)}
                      />
                    </label>
                    <p className="fine">
                      After clicking Authorize on Claude, click Copy Code and paste the full value
                      here, including the <code>#</code> in the middle.
                    </p>
                    {codeError && (
                      <p className="msg bad" role="alert">
                        {codeError}
                      </p>
                    )}
                    {codeExpired ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void launch(remote.provider)}
                      >
                        Get a new link
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="btn"
                        disabled={submitting || !codeInput.trim()}
                      >
                        {submitting ? "Verifying code…" : "Continue"}
                      </button>
                    )}
                  </form>
                </div>
              )}
              <div className="remote-foot">
                {info.data.providers.length > 1 && (
                  <button type="button" className="link msg" onClick={switchProvider}>
                    Use another provider
                  </button>
                )}
                <button
                  type="button"
                  className="link msg"
                  disabled={Boolean(busy)}
                  onClick={() => void cancelAndGoBack()}
                >
                  Cancel and go back
                </button>
              </div>
            </div>
          </div>
        </main>
        <Footer />
      </>
    );
  }

  return (
    <>
    <main className="solo">
      <div>
        <h1>Sign in to {info.data.appName}</h1>
        <p>
          You approve on the provider’s official page and come right back to {info.data.returnsTo}.
        </p>
        <div className="stack">
          <div className="can">
            {info.data.console ? (
              <p>
                aiuth reads your name, email and provider user ID, then deletes the provider sign-in.
              </p>
            ) : (
              <>
                <p>
                  {info.data.connectedProviders.length > 0
                    ? `Already connected: ${info.data.connectedProviders
                        .map((id) => PROVIDERS[id].name)
                        .join(", ")}. The new provider joins the same private container.`
                    : `${info.data.appName} will get your name, email and plan, and can send requests to your AI account. They count toward your own usage limits.`}
                </p>
                <p>
                  Your provider sign-in stays in a private container and is deleted when you
                  disconnect. The app never sees your password.
                </p>
              </>
            )}
          </div>
          {error && (
            <p className="msg bad" role="alert">
              {error}
            </p>
          )}
          {info.data.providers.length === 0 ? (
            <p className="msg bad" role="alert">
              No provider is available right now. Try again later.
            </p>
          ) : (
            <div className="providers">
              {info.data.providers.map((id) => (
                <ProviderButton
                  key={id}
                  id={id}
                  lastUsed={last === id}
                  tag={info.data.connectedProviders.includes(id) ? "Connected" : undefined}
                  disabled={Boolean(busy)}
                  onClick={() => void launch(id)}
                />
              ))}
            </div>
          )}
          <p className="fine">
            By continuing you agree to the <Link to="/terms">Terms of Use</Link> and{" "}
            <Link to="/privacy">Privacy Policy</Link> of aiuth.
          </p>
          <p className="msg">
            <button
              type="button"
              className="link"
              disabled={Boolean(busy)}
              onClick={() => void cancelAndGoBack()}
            >
              Cancel and go back
            </button>
          </p>
        </div>
      </div>
    </main>
    <Footer />
    </>
  );
}
