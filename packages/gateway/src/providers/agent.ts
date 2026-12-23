import { CATALOG } from "../catalog";
import type { KitConfig } from "../config";
import { GatewayError } from "../errors";
import { agentChat, agentModels, agentOutput, agentSignedIn } from "../sandbox/agent-run";
import type { AgentSignIn } from "../sandbox/agent-sign-in";
import { AGENTS, type AgentId } from "../sandbox/agents";
import type { Cli } from "../sandbox/cli";
import type { SandboxDriver } from "../sandbox/types";
import { type Identity, type Provider, RefreshError } from "./types";

const FAR = new Date("2100-01-01");

// Reads who signed in from what the CLI saved. Only fields that name a person count: a wrong guess
// here, such as an organization's ID, would give two people the same connection.
const READ_IDENTITY = `const fs = require("fs"), path = require("path"), crypto = require("crypto");
const home = process.env.HOME, found = {};
const keep = (name, value) => {
  if ((typeof value === "string" || typeof value === "number") && String(value).trim() && !found[name]) found[name] = String(value).trim().slice(0, 300);
};
const claims = (text) => {
  try { return JSON.parse(Buffer.from(text.split(".")[1], "base64url").toString("utf8")); } catch { return undefined; }
};
const walk = (value, depth) => {
  if (depth > 8 || value === null) return;
  if (typeof value === "string") {
    if (!/^eyJ[\\w-]+\\.[\\w-]+\\.[\\w-]*$/.test(value)) return;
    const payload = claims(value);
    if (!payload) return;
    keep("sub", payload.sub); keep("email", payload.email); keep("name", payload.name);
    return;
  }
  if (typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    if (/^(user_?id|principal_id)$/i.test(key)) keep("user", item);
    else if (key === "login") keep("login", item);
    else if (/^email$/i.test(key)) keep("email", item);
    else if (/^(display_?name|full_?name)$/i.test(key)) keep("name", item);
    walk(item, depth + 1);
  }
};
const read = (file, depth) => {
  let info;
  try { info = fs.lstatSync(file); } catch { return; }
  if (info.isDirectory() && depth < 3) for (const name of fs.readdirSync(file).sort()) read(path.join(file, name), depth + 1);
  if (!info.isFile() || info.size > 1e6 || !/\\.json$/.test(file)) return;
  try { walk(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\\s*\\/\\/.*$/gm, "")), 0); } catch {}
};
try {
  const account = JSON.parse(process.env.AIUTH_WHOAMI || "null");
  if (account) { keep("user", account.id ?? account.ID); keep("name", account.name ?? account.Name); walk(account, 0); }
} catch {}
for (const name of JSON.parse(process.env.AIUTH_PATHS)) read(path.join(home, name), 0);
try {
  const key = fs.readFileSync(home + "/.aiuth/key", "utf8");
  found.key = crypto.createHash("sha256").update(key).digest("hex");
  found.end = key.slice(-4);
} catch {}
process.stdout.write(JSON.stringify(found));`;

type Found = Partial<Record<"user" | "sub" | "login" | "email" | "name" | "key" | "end", string>>;

export async function agentIdentity(driver: SandboxDriver, key: string, id: AgentId, fallback: string): Promise<Identity> {
  const { identity = [], whoami } = AGENTS[id];
  const { account } = CATALOG[id];
  const about = whoami ? (await agentOutput(driver, key, id, whoami)).stdout : "";
  const { stdout } = await agentOutput(driver, key, id, `exec node -e '${READ_IDENTITY}'`, {
    AIUTH_PATHS: JSON.stringify(identity),
    AIUTH_WHOAMI: about.trim(),
  });
  let found: Found = {};
  try {
    found = JSON.parse(stdout) as Found;
  } catch {}
  const email = found.email?.includes("@") ? found.email.toLowerCase() : undefined;
  return {
    // Without a user ID, each sign-in is a new connection, which is safer than mixing up two people.
    subject: found.key ?? found.user ?? found.sub ?? found.login ?? fallback,
    label: email ?? found.login ?? (found.end ? `${account} key ending in ${found.end}` : `${account} account`),
    email,
    name: found.name ?? found.login ?? email?.split("@")[0],
    username: found.login ?? email?.split("@")[0],
  };
}

/** A provider from the catalog, through its own CLI in a sandbox that only this person uses. */
export function agentProvider(
  id: AgentId,
  config: KitConfig,
  driver: SandboxDriver,
  cli: Cli,
  signIn: AgentSignIn,
): Provider {
  return {
    id,
    async start({ state, userId, flowHash, ephemeralOnCancel }) {
      const step = await signIn.start(
        id,
        userId,
        `${config.publicUrl}/providers/${id}/callback?${new URLSearchParams({ state, code: "cli" })}`,
        { callerKey: flowHash ?? userId, ephemeralOnCancel: ephemeralOnCancel ?? false },
      );
      return { url: step.url, step, secrets: { verifier: "", nonce: "", expectedSubject: userId } };
    },
    async finish({ params, secrets }) {
      const ownerId = secrets.expectedSubject as string;
      const key = cli.keyOf(ownerId, id);
      const release = await cli.hold(key, id);
      try {
        if (params.get("code") !== "cli" || !(await agentSignedIn(driver, key, id)))
          throw new GatewayError(400, "cli_signed_out", `The ${CATALOG[id].name} sign-in didn't finish.`);
        return {
          identity: await agentIdentity(driver, key, id, ownerId),
          tokens: { accessToken: key, expiresAt: FAR, scopes: [] },
          planEnabled: true,
        };
      } finally {
        release();
      }
    },
    refresh: async () => {
      throw new RefreshError(false, "signed out");
    },
    revoke: async () => false,
    async models({ token }) {
      const release = await cli.hold(token, id);
      try {
        return await agentModels(driver, token, id);
      } finally {
        release();
      }
    },
    async chat({ token }, request, signal) {
      async function* events() {
        const release = await cli.hold(token, id);
        try {
          yield* agentChat(driver, token, id, request, signal);
        } finally {
          release();
        }
      }
      return { kind: "events", events: events() };
    },
  };
}
