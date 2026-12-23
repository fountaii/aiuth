import { Link, createFileRoute } from "@tanstack/react-router";
import { PLAN_LIST } from "@oauth/auth/plans";
import { useEffect, useRef } from "react";

import Footer from "@/components/footer";
import { GitHubLink } from "@/components/github-link";
import { ProviderLogo } from "@/components/provider-button";
import { type Stage, createSwarm, shapes } from "@/lib/swarm";

export const Route = createFileRoute("/")({ component: Landing });

/** The particles are decoration: the page reads the same without them. */
function useSwarm() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    let swarm: ReturnType<typeof createSwarm> = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let gone = false;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = innerWidth < 760 || (navigator.hardwareConcurrency || 8) <= 4;
    const N = small ? 48 * 27 * 27 : 48 * 42 * 42;
    const dot = small ? 1.4 : 1.9;
    const font = document.fonts.load('700 100px "Inter Tight"');
    void Promise.race([font, new Promise((resolve) => setTimeout(resolve, 2500))]).then(() => {
      if (gone || !canvas.current || !root.current) return;
      const stage = (id: string, options: Omit<Stage, "zone" | "el">): Stage => {
        const zone = document.getElementById(id) as HTMLElement;
        return { zone, el: zone.querySelector(".stage") as HTMLElement, ...options };
      };
      try {
        const word = shapes.word(N, "aiuth");
        const slab = { fit: 0.9, rx: 0.17, ry: -0.6, turn: 0.5, sway: 0.05, size: dot };
        const hero = stage("top", { shape: word, fit: 1, rx: 0.05, sway: 0.1, turn: 0.25, size: small ? 1.25 : 1.5, light: 0.8, flash: 0.3 });
        const final = stage("start", { shape: word, fit: 1, rx: 0.04, sway: 0.08, size: small ? 1.25 : 1.6, light: 1.1, flash: 0.3 });
        swarm = createSwarm(
          canvas.current,
          [
            hero,
            stage("how", { ...slab, shape: shapes.stack(N, { layers: 24, tall: 0.4, deep: 0.4, rain: 0.05, light: 1.15 }), lit: 1 }),
            stage("identify", { ...slab, shape: shapes.stack(N, { gap: 0.16, wire: 0.005, tall: 0.22, deep: 0.2, light: 1.1 }), fit: 0.95 }),
            stage("use", { ...slab, shape: shapes.stack(N, { layers: 24, tall: 0.4, deep: 0.4, light: 1.2 }) }),
            stage("providers", { ...slab, shape: shapes.stack(N, { layers: 30, tall: 0.34, deep: 0.32, fray: 1 }), turn: 0.3 }),
            final,
          ],
          { N, still, limeEl: final.zone },
        );
        if (swarm && !still)
          timer = setInterval(() => {
            if (document.hidden) return;
            swarm?.sweep(hero, 1500);
            swarm?.sweep(final, 1500);
          }, 7000);
      } catch (error) {
        console.error(error);
      }
      if (!swarm) root.current.classList.add("no-swarm");
    });
    return () => {
      gone = true;
      clearInterval(timer);
      swarm?.destroy();
    };
  }, []);
  return { canvas, root };
}

function Landing() {
  const { canvas, root } = useSwarm();
  return (
    <main className="landing" ref={root}>
      <canvas id="swarm" ref={canvas} aria-hidden="true" />
      <section className="hero" id="top">
        <div className="stage">
          <span className="fallback">aiuth</span>
        </div>
        <div className="hero-text">
          <h1>Sign in with Claude or Codex, the way you sign in with Google.</h1>
          <div>
            <p className="lead">
              One button in your app. You get the person’s name, email and an OpenAI-compatible API
              that runs on their own AI account, in a container of their own.
            </p>
            <div className="actions">
              <Link to="/dashboard" className="btn">
                Open the console
              </Link>
              <GitHubLink className="btn ghost" label="View on GitHub" />
            </div>
          </div>
        </div>
      </section>

      <section className="scene left" id="how">
        <div className="text">
          <h2>Sign in.</h2>
          <p>
            Create an app in the console and put the button with your <code>client_id</code> on your
            site.
          </p>
          <p>
            When someone clicks it, aiuth opens the provider’s official page. They don’t need an
            aiuth account or an API key.
          </p>
        </div>
        <div className="stage" />
      </section>

      <section className="scene right" id="identify">
        <div className="stage" />
        <div className="text">
          <h2>Identify.</h2>
          <p>
            Your registered callback receives a code. Your server trades it, with your client
            secret, for the person’s email, name and plan.
          </p>
          <p>
            Claude and Codex with the same email are one user in your app, kept apart from other
            users and other apps.
          </p>
        </div>
      </section>

      <section className="scene left" id="use">
        <div className="text">
          <h2>Use.</h2>
          <p>Point any OpenAI client at aiuth from your server, with your secret and the user’s ID.</p>
          <pre className="code mt-7">
            <code>
              {"const ai = new OpenAI({\n  baseURL: `${AIUTH_URL}/v1`,\n  apiKey: CLIENT_SECRET,\n  defaultHeaders: {\n    \"X-Connection-Id\": user.id,\n  },\n});\n\n"}
              <i>{"// the model name picks Claude or Codex"}</i>
              {"\nawait ai.chat.completions.create({\n  model,\n  messages,\n  stream: true,\n});"}
            </code>
          </pre>
        </div>
        <div className="stage" />
      </section>

      <section className="open" id="providers">
        <div className="side">
          <div className="stage" />
        </div>
        <div>
          <h2>Two providers, one container per user</h2>
          <dl>
            <dt className="with-mark">
              <ProviderLogo id="claude" size={26} /> Claude, by Anthropic
            </dt>
            <dd>
              Signs in through the official Claude Code, in a sandbox without tools or file access.
              Returns the email, the plan and OpenAI-compatible streaming for text and images.
            </dd>
            <dt className="with-mark">
              <ProviderLogo id="codex" size={26} /> Codex, by OpenAI
            </dt>
            <dd>
              Signs in through the official Codex with the person’s ChatGPT plan. Returns the email,
              the plan and the models that the account really has.
            </dd>
            <dt>Kept apart by app and by person</dt>
            <dd>
              Each container only reaches the providers, stops when it’s idle, and is deleted when
              the person signs out or you revoke the access.
            </dd>
          </dl>
        </div>
      </section>

      <section className="source" id="open-source">
        <div>
          <h2>Read the code, or run it yourself.</h2>
          <p className="lead">
            aiuth is open source under the MIT license: the sign-in, the API, the sandbox and this
            website. Host it with Docker on your own server, or use ours.
          </p>
          <GitHubLink className="btn" label="View on GitHub" />
        </div>
        <pre className="code">
          <code>
            {"git clone https://github.com/fountaii/aiuth.git\ncd aiuth\nbun install\nbun run setup\nbun run db:start\nbun run sandbox:build\nbun run seed:example\nbun run dev"}
          </code>
        </pre>
      </section>

      <section className="pricing" id="pricing">
        <h2>Free while you build. $19 when you launch.</h2>
        <p className="lead">
          People bring their own AI account, so you only pay aiuth for the sign-in and the
          containers, never for tokens.
        </p>
        <ul className="plans">
          {PLAN_LIST.map((plan) => (
            <li key={plan.id}>
              <h3>{plan.name}</h3>
              <p className="price">
                ${plan.price}
                <small>{plan.price ? "per month" : "forever"}</small>
              </p>
              <p>{plan.summary}</p>
              <dl>
                <dt>Apps</dt>
                <dd>{plan.apps}</dd>
                <dt>Connected users</dt>
                <dd>{plan.users}</dd>
              </dl>
              <Link
                to="/dashboard"
                search={plan.price ? { tab: "billing" } : {}}
                className={plan.id === "pro" ? "btn" : "btn ghost"}
              >
                {plan.price ? `Choose ${plan.name}` : "Start free"}
              </Link>
            </li>
          ))}
        </ul>
        <p className="msg">
          A connected user is one person signed in to one of your apps. Revoke someone and the place
          is free again. Prices in US dollars, taxes not included.
        </p>
      </section>

      <section className="final" id="start">
        <div className="stage">
          <span className="fallback">aiuth</span>
        </div>
        <div className="final-text">
          <h2>Put the button in your app.</h2>
          <div>
            <p className="lead">
              Create an app, paste the button and sign in as your first user. Free, with no card.
            </p>
            <div className="actions">
              <Link to="/dashboard" className="btn">
                Open the console
              </Link>
              <GitHubLink className="btn outline" label="View on GitHub" />
            </div>
          </div>
        </div>
      </section>
      <Footer />
    </main>
  );
}
