// Builds the images that the CLIs run in.
//
//   bun run sandbox:build                 Claude and Codex, and what SANDBOX_PROVIDERS lists
//   bun run sandbox:build grok kimi       only these
//   bun run sandbox:build --all           every provider, which takes about 15 GB
//   bun run sandbox:build --missing       skips the images that are there already
//   bun run sandbox:build --list          only prints the names of the images
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { agentBuild } from "../packages/gateway/src/sandbox/agent-images";
import { AGENTS, type AgentId, agentImage, isAgent } from "../packages/gateway/src/sandbox/agents";

const root = join(import.meta.dir, "..");
const folder = join(root, "packages/gateway/sandbox-image");
const settings = join(root, "apps/server/.env");
const setting = (name: string) =>
  process.env[name] ??
  (existsSync(settings) ? readFileSync(settings, "utf8").match(new RegExp(`^${name}=["']?([^"'\\r\\n]*)`, "m"))?.[1] : undefined);

const BASE = setting("SANDBOX_IMAGE") || "agent-login-sandbox:0.3";
const list = (value = "") => value.split(/[\s,]+/).filter(Boolean);

const options = process.argv.slice(2).filter((item) => item.startsWith("--"));
const asked = process.argv.slice(2).filter((item) => !item.startsWith("--"));
const all = options.includes("--all");
const names = all ? Object.keys(AGENTS) : asked.length ? asked : list(setting("SANDBOX_PROVIDERS"));
const isBase = (name: string) => name === "claude" || name === "codex";
const unknown = names.filter((name) => !isAgent(name) && !isBase(name));
if (unknown.length) {
  console.error(`Unknown: ${unknown.join(", ")}. Choose from ${Object.keys(AGENTS).join(", ")}.`);
  process.exit(1);
}

const agents = names.filter(isAgent) as AgentId[];
const withBase = all || !asked.length || names.some(isBase);
if (options.includes("--list")) {
  console.log([...(withBase ? [BASE] : []), ...agents.map((id) => agentImage(BASE, id))].join("\n"));
  process.exit(0);
}

const exists = (tag: string) => Bun.spawnSync(["docker", "image", "inspect", tag]).exitCode === 0;
const build = async (tag: string, args: string[]) => {
  if (options.includes("--missing") && exists(tag)) return true;
  console.log(`\nBuilding ${tag}`);
  const child = Bun.spawn(["docker", "build", "-t", tag, ...args, folder], { stdout: "inherit", stderr: "inherit" });
  return (await child.exited) === 0;
};

const buildAgent = (id: AgentId) => {
  const { file, args } = agentBuild(id);
  return build(agentImage(BASE, id), ["-f", join(folder, file), ...args]);
};

const failed: string[] = [];
if (withBase && !(await build(BASE, []))) failed.push(BASE);
const again: AgentId[] = [];
for (const id of agents) if (!(await buildAgent(id))) again.push(id);
// Most failures are a download that didn't answer, and by now it often does.
if (again.length) console.log(`\nTrying again: ${again.join(", ")}`);
for (const id of again) if (!(await buildAgent(id))) failed.push(id);
if (failed.length) {
  console.error(`\nThese didn't build: ${failed.join(", ")}`);
  process.exit(1);
}
