import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { GitHubLink } from "@/components/github-link";
import { forget, identify } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { queryClient } from "@/utils/trpc";

export default function Header() {
  const navigate = useNavigate();
  const { data: session } = authClient.useSession();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const home = pathname === "/";
  const inConsole = pathname.startsWith("/dashboard");
  const [place, setPlace] = useState("");

  useEffect(() => {
    if (!home) return setPlace("");
    const look = () => {
      const final = document.getElementById("start")?.getBoundingClientRect().top ?? Infinity;
      setPlace(final < 70 ? "off" : scrollY < innerHeight * 0.4 ? "top" : "");
    };
    look();
    addEventListener("scroll", look, { passive: true });
    return () => removeEventListener("scroll", look);
  }, [home]);

  useEffect(() => {
    if (session) identify(session.user);
  }, [session]);

  // The console has its own sidebar, and the sign-in page belongs to the customer's app.
  if (inConsole || pathname === "/connect") return null;

  const signOut = async () => {
    await authClient.signOut();
    forget();
    queryClient.clear();
    navigate({ to: "/" });
  };

  return (
    <header className={`nav ${place}`}>
      <Link to="/" className="logo">
        aiuth
      </Link>
      <nav aria-label="Main">
        {home && (
          <>
            <a className="sect" href="#how">
              How it works
            </a>
            <a className="sect" href="#providers">
              Providers
            </a>
            <a className="sect" href="#pricing">
              Pricing
            </a>
          </>
        )}
        <GitHubLink className="github" />
        {session ? (
          <>
            <Link to="/dashboard" activeProps={{ className: "active" }}>
              Console
            </Link>
            <button type="button" onClick={signOut}>
              Sign out
            </button>
          </>
        ) : (
          <Link to="/login" activeProps={{ className: "active" }}>
            Sign in
          </Link>
        )}
      </nav>
    </header>
  );
}
