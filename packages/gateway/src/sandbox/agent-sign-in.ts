import { CATALOG } from "../catalog";
import { GatewayError } from "../errors";
import { agentError, agentOutput, agentSignedIn, connectAcp, runAgent } from "./agent-run";
import { AGENTS, type AgentId } from "./agents";
import type { Cli } from "./cli";
import type { CliLoginStatus } from "./cli-login";
import type { SandboxDriver, SandboxProcess } from "./types";

const MINUTES = 10;
const COMPLETED_TTL_MS = 2 * 60_000;
/** Anyone can start a sign-in, and each one runs a container, so only so many wait at once. */
const MAX_WAITING = 20;
const RECHECK_MS = 8000;

export type AgentStep =
  | { kind: "redirect"; url: string }
  | { kind: "device"; url: string; userCode: string }
  | { kind: "link" | "code" | "key"; url: string };

type Waiting = {
  id: AgentId;
  key: string;
  callerKey: string;
  kind: AgentStep["kind"];
  next: string;
  process?: SandboxProcess;
  /** The person's code or key is being checked. */
  submitting: boolean;
  checking: boolean;
  checked: number;
  ended: boolean;
  end(result: CliLoginStatus, keepSandbox: boolean): void;
};

// Some CLIs open the browser instead of printing the address. This stands in for the browser.
const withBrowser = (run: string) => `
pid=/tmp/sign-in.pid
bin=/tmp/sign-in-bin
[ -f $pid ] && kill "$(cat $pid)" 2>/dev/null
mkdir -p $bin
printf '#!/bin/sh\\necho "OPEN_URL $1" > /proc/$(cat %s)/fd/1\\n' $pid > $bin/xdg-open
chmod +x $bin/xdg-open
export PATH=$bin:$PATH BROWSER=$bin/xdg-open
echo $$ > $pid
${run}`;

// Asks the provider whether the key works, from inside the sandbox, and saves the one that does.
const SAVE_KEY = `(async () => {
  const fs = require("fs"), dir = process.env.HOME + "/.aiuth";
  for (const { url, post, base } of JSON.parse(process.env.AIUTH_CHECKS)) {
    const headers = { authorization: "Bearer " + process.env.AIUTH_KEY, "content-type": "application/json" };
    const answer = await fetch(url, { headers, signal: AbortSignal.timeout(15000), ...(post ? { method: "POST", body: JSON.stringify(post) } : {}) });
    if (answer.status >= 500 || answer.status === 429) process.exit(4);
    if (answer.status === 401 || answer.status === 403) continue;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(dir + "/key", process.env.AIUTH_KEY, { mode: 0o600 });
    fs.writeFileSync(dir + "/base", base, { mode: 0o600 });
    process.exit(0);
  }
  process.exit(3);
})().catch(() => process.exit(4));`;

/** Plain text, with the address of a terminal link written next to its label. */
export const readable = (text: string) =>
  text
    .replace(/\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g, " $1 ")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?<>=]*[A-Za-z]/g, "")
    .replace(/\r/g, "\n");

const CODE = "[A-Z0-9]{3,5}(?:-[A-Z0-9]{3,5}){1,2}";

/** Finds the sign-in page, and its one-time code, in what a CLI has printed so far. */
export function findPage(
  output: string,
  pages: string[],
  needsCode: boolean,
): { url: string; userCode?: string } | undefined {
  let first: { url: string; userCode: string } | undefined;
  for (const [, address] of output.matchAll(/(https:\/\/[^\s"'<>\\]+)(?=[\s"'<>\\])/g)) {
    let url: URL;
    try {
      url = new URL(address as string);
    } catch {
      continue;
    }
    if (!pages.includes(url.hostname) || url.username || url.password || url.port) continue;
    if (!needsCode) return { url: url.toString() };
    // Some addresses carry the code, some CLIs only print it, and the first address may be another.
    const inUrl = (url.searchParams.get("user_code") ?? url.href.match(/[?&]user_code=([^&#]+)/)?.[1]) || "";
    if (new RegExp(`^${CODE}$`).test(inUrl)) return { url: url.toString(), userCode: inUrl };
    const printed = output.match(new RegExp(`[Cc]ode(?: is|:)?\\s+(${CODE})(?=[\\s.,])`))?.[1];
    if (printed) first ??= { url: url.toString(), userCode: printed };
  }
  return first;
}

/**
 * Signs people in with the CLIs of `agents.ts`. None of them can send the browser back to a server,
 * so the person always approves on the provider's own page: with a one-time code, with one click,
 * or by bringing a code or a key back here.
 */
export function createAgentSignIn(driver: SandboxDriver, cli: Cli) {
  const waiting = new Map<string, Waiting>();
  const completed = new Map<string, { result: CliLoginStatus; timer: ReturnType<typeof setTimeout> }>();

  function remember(callerKey: string, result: CliLoginStatus) {
    clearTimeout(completed.get(callerKey)?.timer);
    const timer = setTimeout(() => completed.delete(callerKey), COMPLETED_TTL_MS);
    timer.unref?.();
    completed.set(callerKey, { result, timer });
  }
  function forget(callerKey: string) {
    clearTimeout(completed.get(callerKey)?.timer);
    completed.delete(callerKey);
  }
  const expired = { status: "failed", message: "This sign-in expired. Start again." } as const;

  /** Ends the sign-in as soon as the CLI has the login, and says whether it does. */
  async function settle(login: Waiting) {
    if (!(await agentSignedIn(driver, login.key, login.id).catch(() => false))) return false;
    login.end({ status: "ready", url: login.next }, true);
    return true;
  }

  return {
    has: (callerKey: string) => waiting.has(callerKey) || completed.has(callerKey),

    async start(
      id: AgentId,
      userId: string,
      next: string,
      options: { callerKey: string; ephemeralOnCancel: boolean },
    ): Promise<AgentStep> {
      if (waiting.size >= MAX_WAITING)
        throw new GatewayError(503, "busy", "Too many people are signing in. Try again in a few minutes.");
      const { callerKey, ephemeralOnCancel } = options;
      const { signIn } = AGENTS[id];
      const info = CATALOG[id];
      const key = cli.keyOf(userId, id);
      const release = await cli.hold(key, id);
      let process: SandboxProcess | undefined;
      let closeAcp: (() => void) | undefined;
      try {
        if (!ephemeralOnCancel && (await agentSignedIn(driver, key, id))) {
          release();
          return { kind: "redirect", url: next };
        }
        forget(callerKey);
        for (const login of [...waiting.values()])
          if (login.callerKey === callerKey || login.key === key) login.end(expired, login.key === key);

        const add = (kind: AgentStep["kind"]) => {
          const login: Waiting = {
            ...{ id, key, callerKey, kind, next, process },
            ...{ submitting: false, checking: false, checked: Date.now(), ended: false },
            end(result, keepSandbox) {
              if (login.ended) return;
              login.ended = true;
              clearTimeout(timer);
              if (waiting.get(callerKey) === login) waiting.delete(callerKey);
              remember(callerKey, result);
              closeAcp?.();
              process?.kill();
              release();
              if (ephemeralOnCancel && !keepSandbox) void driver.remove(key).catch(() => {});
            },
          };
          const timer = setTimeout(() => login.end(expired, false), MINUTES * 60_000);
          timer.unref?.();
          waiting.set(callerKey, login);
          return login;
        };

        if ("key" in signIn) {
          add("key");
          return { kind: "key", url: "key" in info ? info.key.url : info.site };
        }

        const { run, pages, enter } = signIn;
        const needsCode = info.signIn === "device";
        let output = "";
        let read = () => {};
        const feed = (text: string) => {
          output = (output + text).slice(-40_000);
          read();
        };
        let done: Promise<unknown>;
        if (typeof run === "string") {
          const child = await runAgent(driver, key, id, withBrowser(run));
          process = child;
          child.stdin.on("error", () => {});
          for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => feed(chunk.toString()));
          done = child.exited;
        } else {
          const agent = await connectAcp(driver, key, id, withBrowser(run.acp), {
            onLine: (line) => feed(`${line}\n`),
          });
          closeAcp = agent.close;
          done = agent.call("authenticate", { methodId: run.method }).catch((error) => {
            console.error(`${id} sign-in ended:`, error instanceof Error ? error.message : error);
          });
        }

        let entered = false;
        const page = await new Promise<{ url: string; userCode?: string }>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`${id} didn't print a sign-in page: ${readable(output).slice(-600)}`)), 45_000);
          read = () => {
            const text = readable(output);
            if (enter && !entered && enter.test(text)) {
              entered = true;
              process?.stdin.write("\r");
            }
            const found = findPage(text, pages, needsCode);
            if (!found) return;
            clearTimeout(timer);
            resolve(found);
          };
          read();
          void done.then(() => {
            clearTimeout(timer);
            reject(new Error(`${id} ended before the sign-in page: ${readable(output).slice(-600)}`));
          });
        });
        read = () => {};

        const kind = info.signIn as "device" | "link" | "code";
        const login = add(kind);
        // The CLI ends by itself when the person approves, or when the time is over.
        void done.then(async () => {
          if (login.ended || login.submitting) return;
          if ((await settle(login)) || login.ended) return;
          const why = agentError(id, readable(output).slice(-300)).code;
          console.error(`${id} sign-in wasn't approved (${why})`);
          login.end({ status: "failed", message: `The ${info.name} sign-in expired or wasn't approved. Try again.` }, false);
        });
        return kind === "device" ? { kind, url: page.url, userCode: page.userCode as string } : { kind, url: page.url };
      } catch (error) {
        closeAcp?.();
        process?.kill();
        release();
        if (ephemeralOnCancel) void driver.remove(key).catch(() => {});
        if (error instanceof GatewayError) throw error;
        console.error(`${id} sign-in didn't start:`, error);
        throw new GatewayError(503, "cli_login_failed", "The sign-in didn't open. Try again.");
      }
    },

    /** Takes the code from the provider's page, or the API key, that the person pasted. */
    async submit(callerKey: string, raw: string): Promise<{ url: string }> {
      const login = waiting.get(callerKey);
      if (!login || login.ended || (login.kind !== "code" && login.kind !== "key"))
        throw new GatewayError(400, "attempt_expired", "This sign-in expired. Start again to get a fresh link.");
      if (login.submitting) throw new GatewayError(409, "already_submitting", "Already checking. Wait a moment.");
      const { signIn } = AGENTS[login.id];
      const { name } = CATALOG[login.id];
      let value = raw.trim();
      if ("json" in signIn && signIn.json) {
        try {
          value = JSON.stringify(JSON.parse(value));
        } catch {
          throw new GatewayError(400, "invalid_code_format", `Paste all of the text from ${name}'s page, from { to }.`);
        }
      }
      if (!value || value.length > 4000 || /[^\x20-\x7e]/.test(value) || (login.kind === "key" && /\s/.test(value)))
        throw new GatewayError(
          400,
          "invalid_code_format",
          login.kind === "key" ? "That doesn't look like an API key." : `Paste the code shown on ${name}'s page.`,
        );

      login.submitting = true;
      if ("key" in signIn) {
        const { code } = await agentOutput(driver, login.key, login.id, `exec node -e '${SAVE_KEY}'`, {
          AIUTH_KEY: value,
          AIUTH_CHECKS: JSON.stringify(signIn.key),
        }).catch(() => ({ code: -1 }));
        login.submitting = false;
        // A wrong key is easy to fix, so the sign-in stays open.
        if (code === 3) throw new GatewayError(400, "invalid_code", `${name} refused this key. Check it and paste it again.`);
        if (code !== 0) throw new GatewayError(503, "provider_unavailable", "The key couldn't be checked right now. Try again.");
        login.end({ status: "ready", url: login.next }, true);
        return { url: login.next };
      }

      const { process } = login;
      let exited = false;
      void process?.exited.then(() => (exited = true));
      process?.stdin.write(`${value}\n`);
      const limit = Date.now() + 40_000;
      while (!exited && Date.now() < limit) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (!exited && (await settle(login))) return { url: login.next };
      }
      if (await settle(login)) return { url: login.next };
      login.end({ status: "failed", message: "That code wasn't accepted." }, false);
      throw new GatewayError(400, "invalid_code", `That code wasn't accepted or expired. Open ${name} again to get a fresh one.`);
    },

    async status(callerKey: string): Promise<CliLoginStatus> {
      const login = waiting.get(callerKey);
      // Most CLIs end when the person approves. This is for the ones that stay open.
      const polled = login?.kind === "device" || login?.kind === "link";
      if (login && polled && !login.checking && Date.now() - login.checked > RECHECK_MS) {
        login.checking = true;
        await settle(login);
        login.checked = Date.now();
        login.checking = false;
      }
      return completed.get(callerKey)?.result ?? (waiting.has(callerKey) ? { status: "pending" } : expired);
    },

    cancel(callerKey: string) {
      waiting.get(callerKey)?.end(expired, false);
      forget(callerKey);
    },
  };
}
export type AgentSignIn = ReturnType<typeof createAgentSignIn>;
