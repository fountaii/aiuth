import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

import { AGENTS, type AgentId, agentImage } from "./agents";
import type { SandboxDriver } from "./types";

const run = promisify(execFile);

/**
 * Local driver: a hardened container per key. It shares the host's kernel, so it is
 * weaker than a microVM. Use the sbx driver when people you don't trust run agents.
 */
export function dockerDriver(options: {
  image: string;
  allow: string[];
  /** Another prefix keeps a second installation, or the tests, apart. */
  prefix?: string;
}): SandboxDriver {
  const prefix = options.prefix ?? "agent-login";
  const NETWORK = `${prefix}-sandbox`;
  const EGRESS = `${prefix}-egress`;
  const docker = async (...args: string[]) => (await run("docker", args)).stdout.trim();
  const nameOf = (key: string) => `${prefix}-${key}`;
  const inspect = (name: string, format: string) =>
    docker("inspect", "--format", format, name).catch(() => undefined);

  let network: Promise<void> | undefined;
  const ensureNetwork = () =>
    (network ??= (async () => {
      if (!(await docker("network", "ls", "-q", "--filter", `name=^${NETWORK}$`)))
        await docker("network", "create", "--internal", NETWORK);
      const allow = options.allow.join(",");
      const running = await inspect(EGRESS, '{{.State.Running}} {{index .Config.Labels "allow"}}');
      if (running === `true ${allow}`) return;
      await docker("rm", "-f", EGRESS).catch(() => {});
      await docker(
        ...["run", "-d", "--name", EGRESS, "--label", `allow=${allow}`, "--restart", "unless-stopped"],
        ...["--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only"],
        ...["--memory", "128m", "--add-host", "host.docker.internal:host-gateway"],
        ...["-e", `ALLOW=${allow}`, options.image, "node", "/opt/egress.mjs"],
      );
      await docker("network", "connect", NETWORK, EGRESS);
    })().catch((error) => {
      network = undefined;
      throw error;
    }));

  const starting = new Map<string, Promise<void>>();
  const start = async (key: string, agent?: AgentId) => {
    await ensureNetwork();
    const name = nameOf(key);
    const running = await inspect(name, "{{.State.Running}}");
    if (running === "true") return;
    if (running === "false") {
      await docker("start", name);
      return;
    }
    const proxy = `http://${EGRESS}:3128`;
    await docker(
      ...["run", "-d", "--init", "--name", name, "--network", NETWORK],
      ...["--label", "agent-login=sandbox", "--cap-drop", "ALL"],
      ...["--security-opt", "no-new-privileges", "--pids-limit", "256"],
      ...["--memory", (agent && AGENTS[agent].memory) || "1g", "--cpus", "1"],
      ...["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"].flatMap((variable) => [
        "-e",
        `${variable}=${proxy}`,
      ]),
      agent ? agentImage(options.image, agent) : options.image,
    );
  };

  return {
    name: "docker",
    // Two requests can need the same sandbox at once, and only one of them can create it.
    ensure(key, agent) {
      const known = starting.get(key);
      if (known) return known;
      const started = start(key, agent).finally(() => starting.delete(key));
      starting.set(key, started);
      return started;
    },
    async exec(key, command, env = {}) {
      // `-e NAME` without a value reads it from this process, so secrets stay out of the arguments.
      const flags = Object.keys(env).flatMap((variable) => ["-e", variable]);
      const child = spawn("docker", ["exec", "-i", ...flags, nameOf(key), ...command], {
        env: { ...process.env, ...env },
        windowsHide: true,
      });
      return {
        stdin: child.stdin,
        stdout: child.stdout,
        stderr: child.stderr,
        exited: new Promise((resolve) => {
          child.once("error", () => resolve(-1));
          child.once("close", (code) => resolve(code ?? -1));
        }),
        kill: () => void child.kill(),
      };
    },
    stop: async (key) => void (await docker("stop", "-t", "2", nameOf(key)).catch(() => {})),
    remove: async (key) => void (await docker("rm", "-f", nameOf(key)).catch(() => {})),
    exists: async (key) => Boolean(await inspect(nameOf(key), "{{.Id}}")),
    rename: async (fromKey, toKey) => {
      await docker("rename", nameOf(fromKey), nameOf(toKey));
    },
    async copyHomePaths(fromKey, toKey, paths) {
      await this.ensure(fromKey);
      await this.ensure(toKey);
      const list = paths.map((item) => JSON.stringify(item)).join(" ");
      const pack = spawn(
        "docker",
        [
          "exec",
          nameOf(fromKey),
          "sh",
          "-c",
          `cd "$HOME" && found=""; for p in ${list}; do [ -e "$p" ] && found="$found $p"; done; [ -n "$found" ] && tar cf - $found`,
        ],
        { windowsHide: true },
      );
      const unpack = spawn("docker", ["exec", "-i", nameOf(toKey), "sh", "-c", 'cd "$HOME" && tar xf -'], {
        windowsHide: true,
      });
      pack.stdout.pipe(unpack.stdin);
      const done = (child: ReturnType<typeof spawn>) =>
        new Promise<number>((resolve) => {
          child.once("error", () => resolve(-1));
          child.once("close", (code) => resolve(code ?? -1));
        });
      const [packCode, unpackCode] = await Promise.all([done(pack), done(unpack)]);
      if (packCode !== 0 || unpackCode !== 0)
        throw new Error(`Failed to copy credentials between sandboxes (${packCode}/${unpackCode})`);
    },
  };
}
