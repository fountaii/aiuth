import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { authClient } from "@/lib/auth-client";
import { queryClient } from "@/utils/trpc";

export default function Header() {
  const navigate = useNavigate();
  const { data: session } = authClient.useSession();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const home = pathname === "/";
  const endUserFlow = pathname === "/connect";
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

  // The console shell owns its own sidebar and top bar.
  if (inConsole) return null;

  const signOut = async () => {
    await authClient.signOut();
    queryClient.clear();
    navigate({ to: "/" });
  };

  return (
    <header className={`nav ${place}`}>
      <Link to="/" className="logo">
        aiuth
      </Link>
      {!endUserFlow && (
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
      )}
    </header>
  );
}
