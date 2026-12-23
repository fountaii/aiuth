import type { Client, Sandbox } from "@docker/sandbox-sdk";

import type { SandboxDriver } from "./types";

/**
 * Docker Sandboxes: one microVM per key. Needs `sbx` 0.56 or later, signed in, with the
 * local API turned on. Outbound access follows the `sbx policy` rules of the machine.
 */
export function sbxDriver(): SandboxDriver {
  let client: Promise<Client> | undefined;
  const connect = () =>
    (client ??= import("@docker/sandbox-sdk").then((sdk) => sdk.Client.local()));
  const nameOf = (key: string) => `agent-login-${key}`;

  const find = async (key: string): Promise<Sandbox | undefined> => {
    const { SandboxError } = await import("@docker/sandbox-sdk");
    try {
      return await (await connect()).sandboxes.getByDisplayName(nameOf(key));
    } catch (error) {
      if (error instanceof SandboxError && error.isNotFound) return undefined;
      throw error;
    }
  };

  return {
    name: "sbx",
    async ensure(key) {
      const existing = await find(key);
      if (existing) await existing.start();
      else await (await connect()).sandboxes.create({ displayName: nameOf(key), kits: ["codex"] });
    },
    async exec(key, command, env) {
      const sandbox = await find(key);
      if (!sandbox) throw new Error("Sandbox not found");
      const [file, ...args] = command;
      const child = sandbox.spawn(file as string, args, { env });
      return {
        stdin: child.stdin,
        stdout: child.stdout,
        stderr: child.stderr,
        exited: new Promise((resolve) => {
          child.once("error", () => resolve(-1));
          child.once("close", () => resolve(child.exitCode ?? -1));
        }),
        kill: () => void child.kill(),
      };
    },
    stop: async (key) => void (await (await find(key))?.stop()),
    remove: async (key) => void (await (await find(key))?.delete()),
  };
}
