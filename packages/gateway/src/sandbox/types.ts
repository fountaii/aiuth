import type { Readable, Writable } from "node:stream";

export type SandboxProcess = {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  /** Resolves with the exit code; -1 when the process never ran. */
  exited: Promise<number>;
  kill(): void;
};

export interface SandboxDriver {
  name: string;
  /** Creates or starts the sandbox. Safe to call every time. */
  ensure(key: string): Promise<void>;
  exec(key: string, command: string[], env?: Record<string, string>): Promise<SandboxProcess>;
  stop(key: string): Promise<void>;
  remove(key: string): Promise<void>;
  exists?(key: string): Promise<boolean>;
  rename?(fromKey: string, toKey: string): Promise<void>;
  copyHomePaths?(fromKey: string, toKey: string, paths: string[]): Promise<void>;
}
