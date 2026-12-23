// Plandex is a server that keeps its plans in PostgreSQL, so both run inside the person's sandbox.
// `chat` answers the message on stdin and prints one JSON object per line: {text}, {usage}, {error}.
// It starts `serve` when nobody did yet, and `serve` stays up until the sandbox stops.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const HOME = join(homedir(), ".plandex");
const ACCOUNT = join(HOME, "account.json");
const DATA = join(HOME, "db");
const POSTGRES = "/usr/lib/postgresql/15/bin";
// The server looks here for LiteLLM, which only carries the providers that we don't use. This
// answers in its place, and being the only one that can listen here, it's also the lock.
const PORT = 4000;
const API = "http://127.0.0.1:8099";
const VERSION = "2.2.1";

const children = [];
process.once("exit", () => children.forEach((child) => child.kill("SIGKILL")));

const saved = (name) => readFileSync(join(homedir(), ".aiuth", name), "utf8").trim();

async function up(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

async function until(check, what) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(`${what} didn't start`);
}

function plandex(env = {}) {
  const child = spawn("/opt/plandex/plandex-server", {
    cwd: "/opt/plandex",
    stdio: "ignore", // it logs the conversations
    env: {
      ...process.env,
      GOENV: "development",
      DATABASE_URL: "postgres://node@127.0.0.1:5432/postgres?sslmode=disable",
      PLANDEX_BASE_DIR: join(HOME, "files"),
      ...env,
    },
  });
  children.push(child);
  return child;
}

async function call(method, path, body, account) {
  const token = account && Buffer.from(JSON.stringify(account)).toString("base64").replaceAll("+", "-").replaceAll("/", "_");
  const response = await fetch(API + path, {
    method,
    headers: { "X-Client-Version": VERSION, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response;
}
const json = async (...args) => (await call(...args)).json();

async function start() {
  if (!existsSync(join(DATA, "PG_VERSION")))
    spawnSync(join(POSTGRES, "initdb"), ["-D", DATA, "-U", "node", "-A", "trust", "-E", "UTF8", "--locale=C.UTF-8"]);
  rmSync(join(DATA, "postmaster.pid"), { force: true }); // left by a sandbox that stopped
  const settings = ["listen_addresses=127.0.0.1", "unix_socket_directories=/tmp", "shared_buffers=16MB"];
  children.push(spawn(join(POSTGRES, "postgres"), ["-D", DATA, ...settings.flatMap((item) => ["-c", item])], { stdio: "ignore" }));
  await until(() => spawnSync(join(POSTGRES, "pg_isready"), ["-h", "127.0.0.1"]).status === 0, "The database");

  if (!existsSync(ACCOUNT)) {
    // Local mode creates an account and signs anyone in without a PIN, and the server listens to
    // the whole network. So it only lasts as long as it takes to sign in once.
    const local = plandex({ LOCAL_MODE: "1" });
    await until(() => up(`${API}/health`), "Plandex");
    const who = { email: "local-admin@plandex.ai", pin: "", userName: "Local Admin" };
    const { token } = await json("POST", "/accounts", who).catch(() => json("POST", "/accounts/sign_in", who));
    const account = { token };
    account.orgId = (await json("POST", "/orgs", { name: "Local Org" }, account)).id;
    account.projectId = (await json("POST", "/projects", { name: "chat" }, account)).id;
    writeFileSync(ACCOUNT, JSON.stringify(account), { mode: 0o600 });
    const gone = new Promise((resolve) => local.once("exit", resolve));
    local.kill("SIGKILL");
    await gone;
  }
  plandex().once("exit", () => process.exit(1));
  await until(() => up(`${API}/health`), "Plandex");
  return JSON.parse(readFileSync(ACCOUNT, "utf8"));
}

const ROLES = {
  planner: "planner",
  planSummary: "summarizer",
  builder: "builder",
  namer: "names",
  commitMsg: "commit-messages",
  execStatus: "auto-continue",
};
const known = new Set();
let saving = Promise.resolve();

/** Tells the server about the model. The list is replaced as a whole, so one at a time. */
function remember(account, model, base) {
  const next = saving.then(async () => {
    const name = `${base} ${model}`;
    if (known.has(name)) return;
    await call(
      "POST",
      "/custom_models",
      {
        providers: [{ name: "app", baseUrl: base, apiKeyEnvVar: "APP_KEY" }],
        models: [...new Set([...known, name])].map((item) => ({
          modelId: `app/${item.split(" ")[1]}`,
          publisher: "app",
          description: "",
          defaultMaxConvoTokens: 75_000,
          maxTokens: 128_000,
          maxOutputTokens: 16_000,
          reservedOutputTokens: 16_000,
          preferredOutputFormat: "xml",
          providers: [{ provider: "custom", customProvider: "app", modelName: item.split(" ")[1] }],
        })),
      },
      account,
    );
    known.add(name);
  });
  saving = next.catch(() => {});
  return next;
}

async function chat(account, { model, base, key, prompt }, say, signal) {
  await remember(account, model, base);
  const { id } = await json("POST", `/projects/${account.projectId}/plans`, { name: "chat" }, account);
  try {
    const role = (name) => ({ role: name, modelId: `app/${model}`, temperature: 0.7, topP: 1 });
    const pack = Object.fromEntries(Object.entries(ROLES).map(([field, name]) => [field, role(name)]));
    await call("PUT", `/plans/${id}/main/settings`, { modelPack: { name: "app", description: "", ...pack } }, account);
    const response = await call(
      "POST",
      `/plans/${id}/main/tell`,
      // A chat without context: no files go in, and nothing is built or run.
      { prompt, buildMode: "none", connectStream: true, isChatOnly: true, authVars: { APP_KEY: key }, projectPaths: {} },
      account,
    );
    let text = "";
    const decoder = new TextDecoder();
    const read = (message) => {
      if (message.type === "multi") return message.streamMessages.some(read);
      if (message.type === "reply") say({ text: message.replyChunk });
      if (message.type === "error") {
        // When it can't reach the model it crashes, and the message is a stack trace.
        const reason = message.error?.msg ?? "";
        say({ error: !reason || reason.startsWith("Panic") ? "Plandex couldn't reach the model." : reason });
      }
      return ["repliesFinished", "finished", "error", "aborted"].includes(message.type);
    };
    for await (const chunk of response.body) {
      if (signal.aborted) break;
      const parts = (text + decoder.decode(chunk, { stream: true })).split("@@PX@@");
      text = parts.pop();
      if (parts.some((part) => part.startsWith("{") && read(JSON.parse(part)))) break;
    }
  } finally {
    // Nothing of the conversation stays: every message brings all of it.
    await call("DELETE", `/plans/${id}/main/stop`, undefined, account).catch(() => {});
    await call("DELETE", `/plans/${id}`, undefined, account).catch(() => {});
  }
}

async function serve() {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  let ready;
  const server = createServer(async (request, response) => {
    if (request.method !== "POST") return void response.end("{}");
    const gone = new AbortController();
    response.once("close", () => gone.abort());
    const say = (piece) => response.write(`${JSON.stringify(piece)}\n`);
    try {
      let body = "";
      for await (const chunk of request.setEncoding("utf8")) body += chunk;
      await chat(await ready, JSON.parse(body), say, gone.signal);
    } catch (error) {
      say({ error: error.message });
    }
    response.end();
  });
  server.once("error", () => process.exit(0)); // someone else is starting it
  server.listen(PORT, "127.0.0.1", () => {
    ready = start();
    ready.catch(() => setTimeout(() => process.exit(1), 1000)); // after whoever waits hears of it
  });
}

if (process.argv[2] === "serve") await serve();
else {
  const health = `http://127.0.0.1:${PORT}/health`;
  if (!(await up(health))) {
    spawn(process.execPath, [import.meta.filename, "serve"], { detached: true, stdio: "ignore", cwd: "/" }).unref();
    await until(() => up(health), "Plandex");
  }
  const response = await fetch(`http://127.0.0.1:${PORT}/chat`, {
    method: "POST",
    body: JSON.stringify({ model: process.env.MODEL, base: saved("base"), key: saved("key"), prompt: readFileSync(0, "utf8") }),
  });
  for await (const chunk of response.body) process.stdout.write(chunk);
}
