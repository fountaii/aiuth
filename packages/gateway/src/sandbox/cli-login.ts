import { createServer, type Server } from "node:http";

import { GatewayError } from "../errors";
import type { Cli, CliTool } from "./cli";
import type { SandboxDriver, SandboxProcess } from "./types";

const COMMAND: Record<CliTool, string> = { claude: "claude auth login", codex: "codex login" };
const SIGN_IN_HOSTS = new Set(["claude.ai", "claude.com", "platform.claude.com", "auth.openai.com"]);
const MINUTES = 10;
/** Anyone can start a sign-in, and each one runs a container, so only so many wait at once. */
const MAX_WAITING = 10;

// The CLI "opens the browser" with this command, which prints the address for us instead.
const script = (tool: CliTool) => `
pid=/tmp/login-${tool}.pid
bin=/tmp/login-bin-${tool}
[ -f $pid ] && kill "$(cat $pid)" 2>/dev/null
mkdir -p $bin
printf '#!/bin/sh\\necho "OPEN_URL $1" > /proc/$(cat %s)/fd/1\\n' $pid > $bin/xdg-open
chmod +x $bin/xdg-open
export PATH=$bin:$PATH BROWSER=$bin/xdg-open
echo $$ > $pid
exec ${COMMAND[tool]}`;

// Gives the answer to the CLI and, like a browser, opens the CLI's own success page.
const DELIVER = `(async () => {
  const answer = await fetch(process.env.ANSWER, { redirect: "manual" });
  const next = answer.headers.get("location");
  if (!next) return;
  const url = new URL(next, process.env.ANSWER);
  if (["localhost", "127.0.0.1"].includes(url.hostname))
    await fetch(url, { signal: AbortSignal.timeout(3000) });
})().catch(() => {})`;

type Pending = {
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

/**
 * The CLIs' normal browser sign-in, for a CLI that runs in a sandbox: the person only approves.
 * The provider returns to a port on localhost, so for that moment this process listens there and
 * passes the answer to the CLI. It works when the browser is on the machine that runs the kit.
 */
export function createCliLogin(driver: SandboxDriver, cli: Cli, publicUrl: string) {
  const pending = new Map<string, Pending>();
  const listeners = new Map<number, { servers: Server[]; users: number }>();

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
          const login = pending.get(url.searchParams.get("state") ?? "");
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

  return {
    /** Returns the provider's own approval page, or `next` when the CLI is signed in already. */
    async start(
      userId: string,
      tool: CliTool,
      next: string,
      options?: { callerKey?: string; ephemeralOnCancel?: boolean },
    ): Promise<string> {
      if (pending.size >= MAX_WAITING)
        throw new GatewayError(503, "busy", "Too many people are signing in. Try again in a few minutes.");
      const callerKey = options?.callerKey ?? userId;
      const ephemeral = options?.ephemeralOnCancel ?? false;
      const key = cli.keyOf(userId, tool);
      const release = await cli.hold(key);
      let child: SandboxProcess | undefined;
      try {
        if (await cli.signedIn(userId, tool)) {
          release();
          return next;
        }
        for (const login of pending.values())
          if (login.key === key && login.tool === tool) login.end(false);
        child = await driver.exec(key, ["sh", "-c", script(tool)]);
        child.stdin.on("error", () => {});
        const url = await openedUrl(child);
        const back = new URL(url.searchParams.get("redirect_uri") ?? "");
        const state = url.searchParams.get("state");
        const port = Number(back.port);
        if (!state || port < 1024 || !["localhost", "127.0.0.1"].includes(back.hostname))
          throw new Error("Unexpected sign-in address");
        await listen(port);
        const process = child;
        const timer = setTimeout(() => pending.get(state)?.end(false), MINUTES * 60_000);
        timer.unref?.();
        pending.set(state, {
          ...{ callerKey, userId, tool, key, port, next, process, path: back.pathname },
          end(keepSandbox = false) {
            if (!pending.delete(state)) return;
            clearTimeout(timer);
            unlisten(port);
            process.kill();
            release();
            if (ephemeral && !keepSandbox) void driver.remove(key).catch(() => {});
          },
        });
        return url.toString();
      } catch (error) {
        child?.kill();
        release();
        if (ephemeral) void driver.remove(key).catch(() => {});
        if (error instanceof GatewayError) throw error;
        console.error(`${tool} sign-in didn't start:`, error);
        throw new GatewayError(503, "cli_login_failed", "The sign-in didn't open. Try again.");
      }
    },

    /** Hands the provider's answer to the CLI. Undefined when this caller has no such sign-in. */
    async finish(callerKey: string, params: URLSearchParams): Promise<string | undefined> {
      const login = pending.get(params.get("state") ?? "");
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
  };
}

function openedUrl(child: SandboxProcess) {
  return new Promise<URL>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("The CLI didn't open a page")), 30_000);
    const read = (chunk: Buffer) => {
      output = (output + chunk).slice(-20_000);
      const address = output.match(/OPEN_URL (https:\/\/\S+)\s/)?.[1];
      if (!address) return;
      clearTimeout(timer);
      const url = new URL(address);
      if (SIGN_IN_HOSTS.has(url.hostname)) resolve(url);
      else reject(new Error(`Unexpected sign-in host: ${url.hostname}`));
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    void child.exited.then((code) => {
      clearTimeout(timer);
      reject(new Error(`The CLI exited with ${code}`));
    });
  });
}
export type CliLogin = ReturnType<typeof createCliLogin>;
