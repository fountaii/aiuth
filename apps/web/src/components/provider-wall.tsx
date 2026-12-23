// Structure: Linear "Customers" (RefCat, 2024-08-15): one quiet wall of marks that
// carries the section by itself. Here the marks are controls: each one puts its provider in the
// sign-in sheet beside it, which is the real one that an app's users see.
import { useEffect, useRef, useState } from "react";

import { ProviderButton, ProviderLogo } from "@/components/provider-button";
import { PROVIDERS, PROVIDER_IDS, type ProviderId, statusOf } from "@/lib/providers";

const COLUMNS = 12;
const ROWS = 3;
const HOW = {
  account: "Approves on the provider’s page",
  link: "Approves on the provider’s page",
  device: "Confirms a one-time code there",
  code: "Approves there, brings a code back",
  key: "Creates an API key and pastes it",
};

export function ProviderWall() {
  const [chosen, setChosen] = useState<ProviderId>("claude");
  const [touring, setTouring] = useState(false);
  const wall = useRef<HTMLDivElement>(null);

  // Walks through the wall while it's in view, until the person takes over.
  useEffect(() => {
    if (!wall.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seen = new IntersectionObserver(([entry]) => setTouring(Boolean(entry?.isIntersecting)), {
      threshold: 0.4,
    });
    seen.observe(wall.current);
    return () => seen.disconnect();
  }, []);
  const [taken, setTaken] = useState(false);
  useEffect(() => {
    if (!touring || taken) return;
    const timer = setInterval(
      () => setChosen((id) => PROVIDER_IDS[(PROVIDER_IDS.indexOf(id) + 1) % PROVIDER_IDS.length] as ProviderId),
      1800,
    );
    return () => clearInterval(timer);
  }, [touring, taken]);

  const { account, cli, vendor, signIn } = PROVIDERS[chosen];
  const pick = (id: ProviderId) => {
    setTaken(true);
    setChosen(id);
  };

  return (
    <section className="wall" id="providers">
      <div className="wall-head">
        <h2>{PROVIDER_IDS.length} AI accounts. One button.</h2>
        <p className="lead">
          Claude and Codex are always there. Turn on the others and choose, app by app, which ones
          your users see. Whatever they pick, your code calls the same API.
        </p>
      </div>
      <div className="wall-body" ref={wall} onPointerEnter={() => setTaken(true)} onFocus={() => setTaken(true)}>
        <div className="wall-marks" role="group" aria-label="Providers">
          {PROVIDER_IDS.map((id) => (
            <button
              type="button"
              key={id}
              aria-pressed={id === chosen}
              aria-label={PROVIDERS[id].name}
              onClick={() => pick(id)}
              onPointerEnter={(event) => event.pointerType === "mouse" && pick(id)}
            >
              <ProviderLogo id={id} size={38} />
              <span>{PROVIDERS[id].name}</span>
            </button>
          ))}
        </div>
        <div className="wall-sheet">
          <div className="connect-link" aria-hidden="true">
            <span className="connect-tile">N</span>
            <svg viewBox={`0 0 ${COLUMNS * 12} ${ROWS * 12}`} className="connect-dots">
              {Array.from({ length: COLUMNS * ROWS }, (_, index) => (
                <circle
                  key={index}
                  cx={Math.floor(index / ROWS) * 12 + 6}
                  cy={(index % ROWS) * 12 + 6}
                  r="3.4"
                  className="is-on"
                />
              ))}
            </svg>
            <span className={`connect-tile is-${chosen}`}>
              <ProviderLogo id={chosen} size={32} />
            </span>
          </div>
          <div className="wall-sheet-body">
            <h3>Sign in to Notepad</h3>
            <div className="wall-button" inert>
              <ProviderButton id={chosen} onClick={() => {}} />
            </div>
            <dl>
              <dt>Account</dt>
              <dd>{account}</dd>
              <dt>The person</dt>
              <dd>{HOW[signIn]}</dd>
              <dt>Answers come from</dt>
              <dd>{cli === vendor ? cli : `${cli}, by ${vendor}`}</dd>
              <dt>Status</dt>
              <dd className="is-status">{statusOf(chosen)}</dd>
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
