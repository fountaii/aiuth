// Himetrica, only on aiuth.dev: a copy that someone else hosts sends nothing. It never loads on
// /connect, whose address has the sign-in parameters of a customer's app and whose visitors
// are that customer's users.
import { SITE_URL } from "@/lib/site";

type Tracker = {
  track(name: string, properties?: Record<string, unknown>): void;
  identify(user: { name?: string; email?: string; metadata?: Record<string, unknown> }): void;
  reset(): void;
};
declare global {
  interface Window {
    himetrica?: Tracker;
  }
}

const KEY = "hm_d75b255abef7c015dd956abf3d1b47e9908b15d4ac70514a";
const HOST = new URL(SITE_URL).hostname;
let waiting: ((tracker: Tracker) => void)[] | undefined;

function send(action: (tracker: Tracker) => void) {
  if (!waiting) return;
  if (window.himetrica) action(window.himetrica);
  else waiting.push(action);
}

export function startAnalytics() {
  if (waiting || ![HOST, `www.${HOST}`].includes(location.hostname)) return;
  if (location.pathname.startsWith("/connect")) return;
  waiting = [];
  const script = document.createElement("script");
  script.src = "https://cdn.himetrica.com/tracker.js";
  script.defer = true;
  script.dataset.apiKey = KEY;
  script.onload = () => {
    for (const action of waiting?.splice(0) ?? []) send(action);
  };
  document.head.append(script);
  // <a data-track="open_console" data-place="hero">
  document.addEventListener("click", (event) => {
    const link = (event.target as Element | null)?.closest<HTMLElement>("[data-track]");
    if (!link) return;
    const { track: name = "", ...properties } = link.dataset;
    track(name, properties);
  });
}

export const track = (name: string, properties?: Record<string, unknown>) =>
  send((tracker) => tracker.track(name, properties));

let known = "";
/** The developer in the console. Never the people who sign in to their apps. */
export function identify(user: { id: string; name: string; email: string; createdAt: Date | string }) {
  if (known === user.id) return;
  known = user.id;
  const metadata = { type: "developer", createdAt: new Date(user.createdAt).toISOString().slice(0, 10) };
  send((tracker) => tracker.identify({ name: user.name, email: user.email, metadata }));
}

export function forget() {
  known = "";
  send((tracker) => tracker.reset());
}
