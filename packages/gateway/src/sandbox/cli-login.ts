import { createServer, type Server } from "node:http";

import { GatewayError } from "../errors";
import type { Cli, CliTool } from "./cli";
import type { SandboxDriver, SandboxProcess } from "./types";

const COMMAND: Record<CliTool, string> = { claude: "claude auth login", codex: "codex login" };
const SIGN_IN_HOSTS = new Set(["claude.ai", "claude.com", "platform.claude.com", "auth.openai.com"]);
const MINUTES = 10;
const COMPLETED_TTL_MS = 2 * 60_000;
/** Anyone can start a sign-in, and each one runs a container, so only so many wait at once. */
const MAX_WAITING = 10;

export type CliLoginMode = "loopback" | "remote";

export type CliLoginStep =
  | { kind: "redirect"; url: string }
  | { kind: "code"; url: string }
  | { kind: "device"; url: string; userCode: string };

export type CliLoginStatus =
  | { status: "pending" }
  | { status: "ready"; url: string }
  | { status: "failed"; message: string };

export const isLoopbackUrl = (address: string) => {
  try {
    return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(new URL(address).hostname);
  } catch {
    return false;
  }
};

// The CLI "opens the browser" with this command, which prints the address for us instead.
const loopbackScript = (tool: CliTool) => `
pid=/tmp/login-${tool}.pid
bin=/tmp/login-bin-${tool}
[ -f $pid ] && kill "$(cat $pid)" 2>/dev/null
mkdir -p $bin
printf '#!/bin/sh\\necho "OPEN_URL $1" > /proc/$(cat %s)/fd/1\\n' $pid > $bin/xdg-open
chmod +x $bin/xdg-open
export PATH=$bin:$PATH BROWSER=$bin/xdg-open
echo $$ > $pid
exec ${COMMAND[tool]}`;

// Remote Claude sign-in: skip browser launch so Claude prints its manual code URL and waits on stdin.
const claudeCodeScript = () => `
pid=/tmp/login-claude.pid
bin=/tmp/login-bin-claude
[ -f $pid ] && kill "$(cat $pid)" 2>/dev/null
mkdir -p $bin
printf '#!/bin/sh\\nexit 1\\n' > $bin/xdg-open
chmod +x $bin/xdg-open
export PATH=$bin:$PATH BROWSER=$bin/xdg-open
echo $$ > $pid
exec claude auth login`;

// Remote Codex sign-in: official device-code authorization, no localhost callback needed.
const codexDeviceScript = () => `
pid=/tmp/login-codex.pid
[ -f $pid ] && kill "$(cat $pid)" 2>/dev/null
echo $$ > $pid
exec codex login --device-auth`;

// Gives the answer to the CLI and, like a browser, opens the CLI's own success page.
const DELIVER = `(async () => {
  const answer = await fetch(process.env.ANSWER, { redirect: "manual" });
  const next = answer.headers.get("location");
  if (!next) return;
  const url = new URL(next, process.env.ANSWER);
  if (["localhost", "127.0.0.1"].includes(url.hostname))
    await fetch(url, { signal: AbortSignal.timeout(3000) });
})().catch(() => {})`;

type LoopbackPending = {
  /** Identity checked on /cli/callback (flow cookie hash or Better-Auth user ID). */
  callerKey: string;
  userId: string;
  tool: CliTool;
  key: string;
  port: number;
  path: string;
  process: SandboxProcess;
  /** Where the browser goes afterwards. That page checks whether the CLI is signed in. */
  next: string;
  end(keepSandbox?: boolean): void;
};

type RemotePending = {
  kind: "code" | "device";
  callerKey: string;
  userId: string;
  tool: CliTool;
  key: string;
  process: SandboxProcess;
  next: string;
  ended: boolean;
  submitting: boolean;
  checking: boolean;
  end(keepSandbox?: boolean): void;
};

type CompletedResult =
  | { status: "ready"; url: string }
  | { status: "failed"; message: string };

const stripAnsi = (text: string) =>
  text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\r/g, "");

/** Accepts either the raw code (`abc#xyz`) or a pasted callback URL containing `?code=&state=`. */
export function normalizePastedCode(raw: string): string | undefined {
  let value = raw.trim();
  if (!value || value.length > 2048 || /[\r\n\0]/.test(value)) return undefined;
  if (/^https?:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      const code = parsed.searchParams.get("code")?.trim();
      const state = parsed.searchParams.get("state")?.trim();
      if (code) value = state ? `${code}#${state}` : code;
    } catch {
      return undefined;
    }
  }
  if (!value || value.length > 2048 || /[\r\n\0]/.test(value)) return undefined;
  return value;
}

/**
 * Signs in with the official CLIs running inside a sandbox:
 * - On localhost, listens briefly on the CLI's loopback callback port for a 1-click redirect.
 * - On remote hosts (VPS / cloud), uses each CLI's official remote flow (Codex device-auth and
 *   Claude manual code paste) so the browser never gets redirected to an unreachable localhost port.
 */
export function createCliLogin(driver: SandboxDriver, cli: Cli, publicUrl: string) {
  const defaultMode: CliLoginMode = isLoopbackUrl(publicUrl) ? "loopback" : "remote";
  const byState = new Map<string, LoopbackPending>();
  const byCaller = new Map<string, RemotePending>();
  const completed = new Map<string, { result: CompletedResult; timer: ReturnType<typeof setTimeout> }>();
  const listeners = new Map<number, { servers: Server[]; users: number }>();

  function remember(callerKey: string, result: CompletedResult) {
    const prev = completed.get(callerKey);
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => completed.delete(callerKey), COMPLETED_TTL_MS);
    timer.unref?.();
    completed.set(callerKey, { result, timer });
  }

  function forget(callerKey: string) {
    const prev = completed.get(callerKey);
    if (!prev) return;
    clearTimeout(prev.timer);
    completed.delete(callerKey);
  }

  async function listen(port: number) {
    const known = listeners.get(port);
    if (known) {
      known.users++;
      return;
    }
    const start = (host: string) =>
      new Promise<Server>((resolve, reject) => {
        const server = createServer((request, response) => {
          // Bounce to the kit's address: its session cookie shows that the same person came back.
          const url = new URL(request.url ?? "/", "http://localhost");
          const login = byState.get(url.searchParams.get("state") ?? "");
          if (request.method !== "GET" || !login || login.port !== port || login.path !== url.pathname) {
            response.writeHead(404).end();
            return;
          }
          response
            .writeHead(302, {
              location: `${publicUrl}/cli/callback${url.search}`,
              "referrer-policy": "no-referrer",
              "cache-control": "no-store",
            })
            .end();
        });
        server.once("error", reject);
        server.listen(port, host, () => resolve(server));
      });
    const servers = [await start("127.0.0.1")];
    // "localhost" may mean either one. Machines without IPv6 only have the first.
    await start("::1").then((server) => servers.push(server), () => {});
    listeners.set(port, { servers, users: 1 });
  }

  function unlisten(port: number) {
    const known = listeners.get(port);
    if (!known || --known.users > 0) return;
    listeners.delete(port);
    for (const server of known.servers) server.close();
  }

  function clearExisting(key: string, tool: CliTool, callerKey: string) {
    forget(callerKey);
    for (const login of [...byState.values()])
      if ((login.key === key && login.tool === tool) || login.callerKey === callerKey) login.end(false);
    for (const login of [...byCaller.values()])
      if ((login.key === key && login.tool === tool) || login.callerKey === callerKey) login.end(false);
  }

  return {
    mode: defaultMode,

    /** Starts a CLI sign-in and returns either a redirect URL, a manual code step, or a device code step. */
    async start(
      userId: string,
      tool: CliTool,
      next: string,
      options?: { callerKey?: string; ephemeralOnCancel?: boolean; mode?: CliLoginMode },
    ): Promise<CliLoginStep> {
      if (byState.size + byCaller.size >= MAX_WAITING)
        throw new GatewayError(503, "busy", "Too many people are signing in. Try again in a few minutes.");
      const callerKey = options?.callerKey ?? userId;
      const ephemeral = options?.ephemeralOnCancel ?? false;
      const mode = options?.mode ?? defaultMode;
      const key = cli.keyOf(userId, tool);
      const release = await cli.hold(key);
      let child: SandboxProcess | undefined;
      try {
        if (await cli.signedIn(userId, tool)) {
          release();
          return { kind: "redirect", url: next };
        }
        clearExisting(key, tool, callerKey);

        if (mode === "loopback") {
          child = await driver.exec(key, ["sh", "-c", loopbackScript(tool)]);
          child.stdin.on("error", () => {});
          const url = await openedUrl(child);
          const back = new URL(url.searchParams.get("redirect_uri") ?? "");
          const state = url.searchParams.get("state");
          const port = Number(back.port);
          if (!state || port < 1024 || !["localhost", "127.0.0.1"].includes(back.hostname))
            throw new Error("Unexpected sign-in address");
          await listen(port);
          const process = child;
          const timer = setTimeout(() => byState.get(state)?.end(false), MINUTES * 60_000);
          timer.unref?.();
          byState.set(state, {
            callerKey,
            userId,
            tool,
            key,
            port,
            next,
            process,
            path: back.pathname,
            end(keepSandbox = false) {
              if (!byState.delete(state)) return;
              clearTimeout(timer);
              unlisten(port);
              process.kill();
              release();
              if (ephemeral && !keepSandbox) void driver.remove(key).catch(() => {});
            },
          });
          return { kind: "redirect", url: url.toString() };
        }

        // Remote mode: Claude uses manual code paste, Codex uses official device-code authorization.
        if (tool === "claude") {
          child = await driver.exec(key, ["sh", "-c", claudeCodeScript()]);
          child.stdin.on("error", () => {});
          const url = await readManualCodeUrl(child);
          const process = child;
          const login: RemotePending = {
            kind: "code",
            callerKey,
            userId,
            tool,
            key,
            process,
            next,
            ended: false,
            submitting: false,
            checking: false,
            end(keepSandbox = false) {
              if (login.ended) return;
              login.ended = true;
              if (byCaller.get(callerKey) === login) byCaller.delete(callerKey);
              clearTimeout(timer);
              process.kill();
              release();
              if (ephemeral && !keepSandbox) void driver.remove(key).catch(() => {});
            },
          };
          const timer = setTimeout(() => {
            remember(callerKey, { status: "failed", message: "This sign-in expired. Start again." });
            login.end(false);
          }, MINUTES * 60_000);
          timer.unref?.();
          byCaller.set(callerKey, login);
          void process.exited.then(() => {
            if (login.ended || login.submitting) return;
            remember(callerKey, {
              status: "failed",
              message: "The Claude sign-in closed before finishing. Try again.",
            });
            login.end(false);
          });
          return { kind: "code", url: url.toString() };
        }

        child = await driver.exec(key, ["sh", "-c", codexDeviceScript()]);
        child.stdin.on("error", () => {});
        const { url, userCode } = await readDevicePrompt(child);
        const process = child;
        const login: RemotePending = {
          kind: "device",
          callerKey,
          userId,
          tool,
          key,
          process,
          next,
          ended: false,
          submitting: false,
          checking: false,
          end(keepSandbox = false) {
            if (login.ended) return;
            login.ended = true;
            if (byCaller.get(callerKey) === login) byCaller.delete(callerKey);
            clearTimeout(timer);
            process.kill();
            release();
            if (ephemeral && !keepSandbox) void driver.remove(key).catch(() => {});
          },
        };
        const timer = setTimeout(() => {
          remember(callerKey, {
            status: "failed",
            message: "The one-time code expired. Start again to get a new code.",
          });
          login.end(false);
        }, MINUTES * 60_000);
        timer.unref?.();
        byCaller.set(callerKey, login);
        void process.exited.then(async () => {
          if (login.ended) return;
          const signedIn = await cli.signedIn(userId, tool).catch(() => false);
          if (login.ended) return;
          if (signedIn) {
            remember(callerKey, { status: "ready", url: next });
            login.end(true);
          } else {
            remember(callerKey, {
              status: "failed",
              message: "The Codex sign-in expired or wasn't approved. Try again.",
            });
            login.end(false);
          }
        });
        return { kind: "device", url: url.toString(), userCode };
      } catch (error) {
        child?.kill();
        release();
        if (ephemeral) void driver.remove(key).catch(() => {});
        if (error instanceof GatewayError) throw error;
        console.error(`${tool} sign-in didn't start:`, error);
        throw new GatewayError(503, "cli_login_failed", "The sign-in didn't open. Try again.");
      }
    },

    /** Hands the provider's loopback callback answer to the CLI. Undefined when no matching sign-in exists. */
    async finish(callerKey: string, params: URLSearchParams): Promise<string | undefined> {
      const login = byState.get(params.get("state") ?? "");
      if (!login || login.callerKey !== callerKey) return undefined;
      const { process, userId, key, tool, port, path, next } = login;
      let signedIn = false;
      try {
        if (params.has("error")) return next;
        const request = await driver.exec(
          key,
          ["node", "-e", DELIVER],
          { ANSWER: `http://127.0.0.1:${port}${path}?${params}` },
        );
        request.stdin.end();
        request.stdout.resume();
        request.stderr.resume();
        await request.exited;
        // Codex may stay open after it signs in, so don't depend on it to exit.
        let exited = false;
        void process.exited.then(() => (exited = true));
        const limit = Date.now() + 20_000;
        while (!exited && Date.now() < limit) {
          if (await cli.signedIn(userId, tool)) {
            signedIn = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        if (!signedIn) signedIn = await cli.signedIn(userId, tool);
        // Signed in: a moment for the CLI to finish what it does after saving the login.
        if (signedIn && !exited)
          await Promise.race([process.exited, new Promise((resolve) => setTimeout(resolve, 1500))]);
        return next;
      } finally {
        login.end(signedIn);
      }
    },

    /** Submits the code copied from Claude's page into the waiting CLI process inside the sandbox. */
    async submitCode(callerKey: string, rawInput: string): Promise<{ url: string }> {
      const login = byCaller.get(callerKey);
      if (!login || login.kind !== "code" || login.ended)
        throw new GatewayError(
          400,
          "attempt_expired",
          "This sign-in expired. Open Claude again to get a fresh link.",
        );
      if (login.submitting)
        throw new GatewayError(409, "already_submitting", "Already checking your code. Wait a moment.");

      const code = normalizePastedCode(rawInput);
      if (!code)
        throw new GatewayError(400, "invalid_code_format", "Paste the code shown on Claude's page.");
      if (login.tool === "claude" && (!code.includes("#") || code.startsWith("#") || code.endsWith("#")))
        throw new GatewayError(
          400,
          "invalid_code_format",
          "That doesn't look like the full code. Copy all of it from Claude, including the # in the middle.",
        );

      login.submitting = true;
      let output = "";
      let formatRejected = false;
      let authFailed = false;
      const onChunk = (chunk: Buffer) => {
        output = (output + stripAnsi(chunk.toString())).slice(-4000);
        if (/including the #|doesn't look like the full code/i.test(output)) formatRejected = true;
        if (/couldn't log in/i.test(output)) authFailed = true;
      };
      login.process.stdout.on("data", onChunk);
      login.process.stderr.on("data", onChunk);
      login.process.stdout.resume();
      login.process.stderr.resume();

      let exited = false;
      void login.process.exited.then(() => (exited = true));
      let signedIn = false;
      try {
        login.process.stdin.write(`${code}\n`);
        const limit = Date.now() + 25_000;
        while (!exited && !formatRejected && !authFailed && Date.now() < limit) {
          if (await cli.signedIn(login.userId, login.tool)) {
            signedIn = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        if (!signedIn && !formatRejected && !authFailed)
          signedIn = await cli.signedIn(login.userId, login.tool).catch(() => false);
        if (signedIn && !exited)
          await Promise.race([
            login.process.exited,
            new Promise((resolve) => setTimeout(resolve, 1500)),
          ]);
      } finally {
        login.process.stdout.off("data", onChunk);
        login.process.stderr.off("data", onChunk);
        login.process.stdout.resume();
        login.process.stderr.resume();
      }

      if (signedIn) {
        remember(callerKey, { status: "ready", url: login.next });
        login.end(true);
        return { url: login.next };
      }
      if (formatRejected && !exited && !login.ended) {
        login.submitting = false;
        throw new GatewayError(
          400,
          "invalid_code_format",
          "That doesn't look like the full code. Copy all of it from Claude, including the # in the middle.",
        );
      }
      login.end(false);
      throw new GatewayError(
        400,
        "invalid_code",
        "That code wasn't accepted or expired. Open Claude again to get a fresh code.",
      );
    },

    /** Polls a pending remote login (such as Codex device-code approval). */
    async status(callerKey: string): Promise<CliLoginStatus> {
      const done = completed.get(callerKey);
      if (done) return done.result;
      const login = byCaller.get(callerKey);
      if (!login || login.ended)
        return { status: "failed", message: "This sign-in expired. Start again." };
      if (login.kind === "device" && !login.checking) {
        login.checking = true;
        try {
          if (await cli.signedIn(login.userId, login.tool)) {
            if (!login.ended) {
              remember(callerKey, { status: "ready", url: login.next });
              login.end(true);
            }
            return { status: "ready", url: login.next };
          }
        } catch {
        } finally {
          login.checking = false;
        }
      }
      return completed.get(callerKey)?.result ?? { status: "pending" };
    },

    /** Cancels any pending login for this caller and removes an ephemeral staging container. */
    cancel(callerKey: string) {
      forget(callerKey);
      const remote = byCaller.get(callerKey);
      if (remote) remote.end(false);
      for (const login of [...byState.values()])
        if (login.callerKey === callerKey) login.end(false);
    },
  };
}

function openedUrl(child: SandboxProcess) {
  return new Promise<URL>((resolve, reject) => {
    let output = "";
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", read);
      child.stderr.off("data", read);
      child.stdout.resume();
      child.stderr.resume();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The CLI didn't open a page"));
    }, 30_000);
    const read = (chunk: Buffer) => {
      output = (output + chunk).slice(-20_000);
      const address = output.match(/OPEN_URL (https:\/\/\S+)\s/)?.[1];
      if (!address) return;
      cleanup();
      const url = new URL(address);
      if (SIGN_IN_HOSTS.has(url.hostname)) resolve(url);
      else reject(new Error(`Unexpected sign-in host: ${url.hostname}`));
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    void child.exited.then((code) => {
      cleanup();
      reject(new Error(`The CLI exited with ${code}`));
    });
  });
}

function readManualCodeUrl(child: SandboxProcess) {
  return new Promise<URL>((resolve, reject) => {
    let output = "";
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", read);
      child.stderr.off("data", read);
      child.stdout.resume();
      child.stderr.resume();
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("Claude didn't print a sign-in link"))),
      30_000,
    );
    const read = (chunk: Buffer) => {
      output = (output + stripAnsi(chunk.toString())).slice(-20_000);
      if (!/paste code/i.test(output)) return;
      const address = output.match(/(https:\/\/[^\s]+)\s/)?.[1];
      if (!address) return;
      try {
        const url = new URL(address);
        if (SIGN_IN_HOSTS.has(url.hostname)) finish(() => resolve(url));
        else finish(() => reject(new Error(`Unexpected sign-in host: ${url.hostname}`)));
      } catch (error) {
        finish(() => reject(error));
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    void child.exited.then((code) =>
      finish(() => reject(new Error(`Claude exited before printing a link (${code})`))),
    );
  });
}

function readDevicePrompt(child: SandboxProcess) {
  return new Promise<{ url: URL; userCode: string }>((resolve, reject) => {
    let output = "";
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", read);
      child.stderr.off("data", read);
      child.stdout.resume();
      child.stderr.resume();
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("Codex didn't print a device code"))),
      30_000,
    );
    const read = (chunk: Buffer) => {
      output = (output + stripAnsi(chunk.toString())).slice(-20_000);
      const urlMatch = output.match(/(https:\/\/[^\s]+)\s/);
      const urlText = urlMatch?.[1];
      if (!urlText) return;
      const afterUrl = output.slice((urlMatch.index ?? 0) + urlMatch[0].length);
      const userCode = afterUrl.match(/\n[ \t]*([A-Z0-9]{3,8}-[A-Z0-9]{3,8})[ \t]*\n/)?.[1];
      if (!userCode) return;
      try {
        const url = new URL(urlText);
        if (!SIGN_IN_HOSTS.has(url.hostname)) {
          finish(() => reject(new Error(`Unexpected sign-in host: ${url.hostname}`)));
          return;
        }
        finish(() => resolve({ url, userCode }));
      } catch (error) {
        finish(() => reject(error));
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    void child.exited.then((code) =>
      finish(() => reject(new Error(`Codex exited before printing a device code (${code})`))),
    );
  });
}

export type CliLogin = ReturnType<typeof createCliLogin>;
