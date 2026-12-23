// Structure: OpenPhone "Connecting Google" (RefCat, 2023-05-25): one narrow sheet that leads with the
// customer's app, says where the person continues to, and keeps the legal links under the sheet.
// The dots are aiuth's own mark, stretched into the link between the app and the provider.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Disclaimer } from "@/components/footer";
import { ProviderLogo } from "@/components/provider-button";
import type { ProviderId } from "@/lib/providers";
import { GITHUB_URL } from "@/lib/site";

const COLUMNS = 12;
const ROWS = 3;

type Props = {
  appName?: string;
  /** The provider in use, or the ones the person can choose. */
  providers?: ProviderId[];
  /** How much of the link is done, from 0 to 1. */
  progress?: number;
  /** Something is happening elsewhere: the dots move. */
  waiting?: boolean;
  children: ReactNode;
};

export function ConnectShell({ appName, providers = [], progress = 0, waiting, children }: Props) {
  return (
    <main className="connect">
      <div className="connect-sheet">
        {appName && (
          <div className={`connect-link ${waiting ? "is-waiting" : ""}`} aria-hidden="true">
            <span className="connect-tile">{Array.from(appName.trim())[0]?.toUpperCase()}</span>
            <svg viewBox={`0 0 ${COLUMNS * 12} ${ROWS * 12}`} className="connect-dots">
              {Array.from({ length: COLUMNS * ROWS }, (_, index) => {
                const column = Math.floor(index / ROWS);
                return (
                  <circle
                    key={index}
                    cx={column * 12 + 6}
                    cy={(index % ROWS) * 12 + 6}
                    r="3.4"
                    className={column < Math.round(progress * COLUMNS) ? "is-on" : undefined}
                    style={{ animationDelay: `${column * 90}ms` }}
                  />
                );
              })}
            </svg>
            <span className="connect-tiles">
              {(providers.length > 3 ? providers.slice(0, 1) : providers).map((id) => (
                <span key={id} className={`connect-tile is-${id}`}>
                  <ProviderLogo id={id} size={32} />
                </span>
              ))}
              {providers.length > 3 && <span className="connect-tile is-more">+{providers.length - 1}</span>}
            </span>
          </div>
        )}
        <div className="connect-body">{children}</div>
      </div>
      <footer className="connect-foot">
        <div>
          <Link to="/" target="_blank" className="powered">
            Powered by <img src="/favicon.svg" alt="" width={20} height={20} /> <b>aiuth</b>
          </Link>
          <nav aria-label="About aiuth">
            <Link to="/terms" target="_blank">
              Terms
            </Link>
            <Link to="/privacy" target="_blank">
              Privacy
            </Link>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          </nav>
        </div>
        <p>
          <Disclaimer />
        </p>
      </footer>
    </main>
  );
}
