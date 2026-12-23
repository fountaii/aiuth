// Structure: Hex and Bolt.new "Logging in" (RefCat, 2025-01-15 and 2025-09-03): one narrow column,
// provider buttons first, legal line underneath.
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import z from "zod";

import Footer from "@/components/footer";
import { ProviderButton } from "@/components/provider-button";
import { track } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { type ProviderId, explain } from "@/lib/providers";
import { trpc } from "@/utils/trpc";

/** Only paths of this site, so a link can't send people somewhere else after they sign in. */
const safeNext = (next?: string) => {
  if (!next) return "/dashboard";
  const url = new URL(next, location.origin);
  return url.origin === location.origin ? url.pathname + url.search : "/dashboard";
};

export const Route = createFileRoute("/login")({
  validateSearch: z.object({
    next: z.string().optional().catch(undefined),
    error: z.string().optional().catch(undefined),
  }),
  beforeLoad: async ({ search }) => {
    const session = await authClient.getSession();
    if (session.data) throw redirect({ href: safeNext(search.next) });
  },
  component: Login,
});

function Login() {
  const search = Route.useSearch();
  const providers = useQuery(trpc.providers.queryOptions());
  const [error, setError] = useState(search.error ? explain(search.error) : "");
  const [busy, setBusy] = useState<ProviderId>();
  const last = authClient.getLastUsedLoginMethod();
  const unavailable = providers.data?.list.length === 0;

  const signIn = async (provider: ProviderId) => {
    track("sign_in_started", { provider });
    setBusy(provider);
    setError("");
    const next = safeNext(search.next);
    const back = new URL("/login", location.origin);
    back.searchParams.set("next", next);
    const result = await authClient.signIn.social({
      provider,
      callbackURL: `${location.origin}${next}`,
      errorCallbackURL: back.toString(),
    });
    if (result.error) {
      setBusy(undefined);
      setError("We couldn't reach the server. Try again.");
    }
  };

  const order: ProviderId[] = last === "codex" ? ["codex", "claude"] : ["claude", "codex"];

  return (
    <>
      <main className="solo">
        <div>
          <h1>Sign in with the button you’re about to ship.</h1>
          <p>The aiuth console uses aiuth. New here? The same button creates your free account.</p>
          <div className="stack">
            {error && (
              <p className="msg bad" role="alert">
                {error}
              </p>
            )}
            {unavailable && (
              <p className="msg bad" role="alert">
                Sign-in isn’t available right now: the server has no sandbox running.
              </p>
            )}
            <div className="providers">
              {order.map((id) => (
                <ProviderButton
                  key={id}
                  id={id}
                  lastUsed={last === id}
                  busy={busy === id}
                  disabled={Boolean(busy) || unavailable}
                  onClick={() => void signIn(id)}
                />
              ))}
            </div>
            <p className="fine">
              We read your name, email and provider user ID, then delete the provider sign-in. By
              continuing you agree to the <Link to="/terms">Terms of Use</Link> and{" "}
              <Link to="/privacy">Privacy Policy</Link>.
            </p>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
