import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import z from "zod";

import Footer from "@/components/footer";
import { ProviderButton } from "@/components/provider-button";
import { PROVIDERS, type ProviderId, explain, lastProvider, startConnectFlow } from "@/lib/providers";
import { trpc, trpcClient } from "@/utils/trpc";

const text = z.coerce.string().optional().catch(undefined);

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
  const autoStarted = useRef(false);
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
    try {
      await startConnectFlow(params, providerId, returnTo());
      if (!info.data?.console) lastProvider.set(providerId);
    } catch (cause) {
      setBusy("");
      setError(cause instanceof Error ? cause.message : "Something failed. Try again.");
    }
  };

  // Supports direct buttons like `/connect?client_id=app_...&provider=claude`.
  useEffect(() => {
    if (autoStarted.current || search.error || !search.provider || !info.data) return;
    if (!info.data.providers.includes(search.provider as ProviderId)) return;
    autoStarted.current = true;
    void launch(search.provider as ProviderId);
  }, [info.data, search.provider, search.error]);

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
          <h1>Opening {label}…</h1>
          <p>
            In a few seconds you’ll approve {info.data.appName} on {PROVIDERS[busy as ProviderId]?.vendor}’s
            official page.
          </p>
        </div>
      </main>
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
              onClick={async () => {
                setBusy("deny");
                setError("");
                try {
                  const { url } = await trpcClient.connect.deny.mutate(params);
                  location.assign(url);
                } catch (cause) {
                  setBusy("");
                  setError(cause instanceof Error ? cause.message : "Something failed. Try again.");
                }
              }}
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
