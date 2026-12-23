import type { ProviderId } from "../catalog";
import { GatewayError } from "../errors";
import { randomToken, sha256 } from "../vault";
import { agentOutput } from "./agent-run";
import { AGENTS, type AgentId, isAgent } from "./agents";
import type { SandboxDriver, SandboxProcess } from "./types";

export type CliTool = "claude" | "codex";

/**
 * The official CLIs, unmodified, each in a sandbox of its own per person. The person signs in
 * with the CLI's own command, and the credentials stay in that sandbox's home folder.
 */
// The person signed in on the web page already, so skip the first-run questions (theme, and trust
// in the sandbox's own empty folder). It only fills in what the CLI hasn't saved yet.
const CLAUDE_READY = `node -e '
const fs = require("fs"), file = process.env.HOME + "/.claude.json";
let saved = {};
try { saved = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { if (error.code !== "ENOENT") process.exit(); }
const work = { hasTrustDialogAccepted: true, ...saved.projects?.["/work"] };
const next = { theme: "dark", hasCompletedOnboarding: true, ...saved, projects: { ...saved.projects, "/work": work } };
fs.writeFileSync(file, JSON.stringify(next, null, 2), { mode: 0o600 });'`;

const COMMANDS: Record<CliTool, { status: string; login: string; run: string; ready?: string }> = {
  claude: { status: "claude auth status", login: "claude auth login", run: "claude", ready: CLAUDE_READY },
  codex: { status: "codex login status", login: "codex login --device-auth", run: "codex" },
};

/** Where the CLIs sign in and get their answers. */
export const CLI_HOSTS = [
  "api.anthropic.com",
  "claude.ai",
  "claude.com",
  "platform.claude.com",
  "auth.openai.com",
  "chatgpt.com",
  "api.openai.com",
];

export type Terminal = {
  process: SandboxProcess;
  resize(cols: number, rows: number): void;
  close(): void;
};

const clamp = (value: number, max: number) =>
  Math.min(max, Math.max(2, Math.floor(Number(value)) || 2));

export function createCli(driver: SandboxDriver, idleMinutes: number) {
  // Claude and Codex share one container per connection. Every other CLI has an image, and so a
  // container, of its own.
  const keyOf = (ownerId: string, tool?: ProviderId) =>
    `box-${sha256(tool && isAgent(tool) ? `${ownerId}:${tool}` : ownerId).slice(0, 24)}`;
  const inUse = new Map<string, number>();
  const idle = new Map<string, ReturnType<typeof setTimeout>>();

  /** Keeps the sandbox running until the returned function is called. */
  async function hold(key: string, tool?: ProviderId) {
    clearTimeout(idle.get(key));
    inUse.set(key, (inUse.get(key) ?? 0) + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const left = (inUse.get(key) ?? 1) - 1;
      if (left > 0) return void inUse.set(key, left);
      inUse.delete(key);
      const timer = setTimeout(() => {
        idle.delete(key);
        if (!inUse.has(key)) void driver.stop(key);
      }, idleMinutes * 60_000);
      timer.unref?.();
      idle.set(key, timer);
    };
    try {
      await driver.ensure(key, tool && isAgent(tool) ? tool : undefined);
    } catch (error) {
      release();
      console.error("sandbox failed to start:", error);
      throw new GatewayError(503, "sandbox_unavailable", "The sandbox didn't start.");
    }
    return release;
  }

  const run = async (key: string, script: string) => {
    const child = await driver.exec(key, ["sh", "-c", script]);
    child.stdin.end();
    child.stdout.resume();
    child.stderr.resume();
    return child.exited;
  };

  return {
    keyOf,
    hold,
    /** False when signed out, and also when the sandbox is stopped or doesn't exist. */
    signedIn: async (userId: string, tool: CliTool) =>
      (await run(keyOf(userId, tool), COMMANDS[tool].status)) === 0,

    async open(userId: string, tool: CliTool, cols: number, rows: number): Promise<Terminal> {
      const key = keyOf(userId, tool);
      const release = await hold(key);
      const file = `/tmp/terminal-${randomToken(9)}`;
      const { status, login, run: start, ready } = COMMANDS[tool];
      const inner = [
        `stty cols ${clamp(cols, 500)} rows ${clamp(rows, 300)}`,
        `tty > ${file}`,
        `echo $$ >> ${file}`,
        `${status} >/dev/null 2>&1 || ${login}`,
        // Someone who skipped the sign-in still gets the CLI's own first-run screens.
        ...(ready ? [`${status} >/dev/null 2>&1 && ${ready}`] : []),
        `exec ${start}`,
      ].join("; ");
      try {
        // `script` gives the CLI a real terminal without needing one on the host.
        const process = await driver.exec(key, ["script", "-qfec", inner, "/dev/null"], {
          TERM: "xterm-256color",
          LANG: "C.UTF-8",
        });
        process.stdin.on("error", () => {});
        void process.exited.then(release);
        return {
          process,
          resize: (c, r) =>
            void run(
              key,
              `stty -F "$(head -n1 ${file})" cols ${clamp(c, 500)} rows ${clamp(r, 300)}`,
            ),
          // Closing `docker exec` leaves the CLI running, so hang up its whole session.
          // Codex ignores the hang-up: whatever is left after a moment is killed.
          close: () => {
            void run(key, `p=$(tail -n1 ${file}); rm -f ${file}; kill -HUP "-$p"; sleep 1; kill -KILL "-$p"`).finally(() =>
              process.kill(),
            );
          },
        };
      } catch (error) {
        release();
        throw error;
      }
    },

    /** Signs one of the other CLIs out and deletes its sandbox. The provider may be unreachable. */
    async removeAgent(ownerId: string, id: AgentId) {
      const key = keyOf(ownerId, id);
      if (driver.exists && !(await driver.exists(key))) return;
      try {
        const release = await hold(key, id);
        await agentOutput(driver, key, id, `timeout 10 sh -c '${AGENTS[id].signOut}'`).finally(release);
      } catch (error) {
        console.error(`${id} sign-out failed:`, error);
      }
      clearTimeout(idle.get(key));
      idle.delete(key);
      await driver.remove(key);
    },

    /** Gives a finished sign-in to its connection, in place of the login that was there before. */
    async promoteAgent(fromOwnerId: string, toOwnerId: string, id: AgentId): Promise<string> {
      const fromKey = keyOf(fromOwnerId, id);
      const toKey = keyOf(toOwnerId, id);
      if (fromKey === toKey || !driver.rename) return fromKey;
      for (const key of [fromKey, toKey]) {
        clearTimeout(idle.get(key));
        idle.delete(key);
      }
      await driver.remove(toKey);
      await driver.rename(fromKey, toKey);
      return toKey;
    },

    /** Signs out just one CLI tool while keeping the shared sandbox alive for other tools. */
    async logout(userId: string, tool: CliTool) {
      const key = keyOf(userId, tool);
      const signedOut = await run(
        key,
        `timeout 10 ${tool === "codex" ? "codex logout" : "claude auth logout"}`,
      ).catch(() => -1);
      return signedOut === 0;
    },

    /** Signs out and deletes the sandbox with everything in it. */
    async remove(userId: string, tool: CliTool) {
      const key = keyOf(userId, tool);
      const signedOut = await run(
        key,
        `timeout 10 ${tool === "codex" ? "codex logout" : "claude auth logout"}`,
      ).catch(() => -1);
      clearTimeout(idle.get(key));
      idle.delete(key);
      await driver.remove(key);
      return signedOut === 0;
    },

    /**
     * Moves a newly authenticated CLI from a staging container into the canonical container for
     * `(app, user)`: renames directly if new, or copies only that CLI's credentials into the
     * user's existing shared container and deletes the staging container.
     */
    async promote(fromOwnerId: string, toOwnerId: string, tool: CliTool): Promise<string> {
      const fromKey = keyOf(fromOwnerId);
      const toKey = keyOf(toOwnerId);
      if (fromKey === toKey) return toKey;
      clearTimeout(idle.get(fromKey));
      idle.delete(fromKey);
      const targetExists = driver.exists ? await driver.exists(toKey) : false;
      if (targetExists && driver.copyHomePaths) {
        const paths = tool === "claude" ? [".claude", ".claude.json"] : [".codex"];
        await driver.copyHomePaths(fromKey, toKey, paths);
        await driver.remove(fromKey);
      } else if (driver.rename) {
        await driver.rename(fromKey, toKey);
      } else {
        return fromKey;
      }
      return toKey;
    },

    /** Signs out all CLIs and deletes the shared sandbox container. */
    async destroy(userId: string) {
      const key = keyOf(userId);
      await Promise.all([
        run(key, "timeout 10 claude auth logout").catch(() => -1),
        run(key, "timeout 10 codex logout").catch(() => -1),
      ]);
      clearTimeout(idle.get(key));
      idle.delete(key);
      await driver.remove(key);
    },
  };
}
export type Cli = ReturnType<typeof createCli>;
