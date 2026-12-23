// OpenHands Agent Canvas is a server, so it runs inside the person's sandbox, where only this
// script can reach it: it listens on 127.0.0.1 and wants a key. Answers the message on stdin and
// prints one JSON object per line: {text}, {usage}, {tool} or {error}.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const API = "http://127.0.0.1:8000";
const say = (piece) => process.stdout.write(`${JSON.stringify(piece)}\n`);
const saved = (name) => readFileSync(join(homedir(), ".aiuth", name), "utf8").trim();

function ownKey() {
  const file = join(homedir(), ".aiuth", "canvas");
  try {
    writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  return readFileSync(file, "utf8");
}
const key = ownKey();

async function call(method, path, body) {
  const response = await fetch(API + path, {
    method,
    headers: { "X-Session-API-Key": key, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response.json();
}
const ready = () => call("GET", "/api/conversations/count").then(() => true, () => false);

async function start() {
  if (await ready()) return;
  // Two messages can come at once. Only the one with the lock starts it, and both wait.
  spawn("flock", ["-n", "/tmp/canvas.lock", "agent-canvas", "--backend-only"], {
    detached: true,
    stdio: "ignore",
    cwd: "/tmp",
    env: { ...process.env, LOCAL_BACKEND_API_KEY: key },
  }).unref();
  for (let i = 0; i < 240; i++) {
    await sleep(250);
    if (await ready()) return;
  }
  throw new Error("Agent Canvas didn't start");
}

async function chat(prompt) {
  mkdirSync("/tmp/empty", { recursive: true });
  const { id } = await call("POST", "/api/conversations", {
    agent: {
      kind: "Agent",
      llm: {
        usage_id: "aiuth",
        // OpenRouter speaks OpenAI's format, and this prefix sends the model's name as it is.
        model: `openai/${process.env.MODEL}`,
        base_url: saved("base"),
        api_key: saved("key"),
        api_mode: "chat",
        stream: true,
        reasoning_effort: null,
      },
      tools: [],
      include_default_tools: [],
      system_prompt: "You are a helpful assistant. Answer directly, in the person's language.",
    },
    workspace: { kind: "LocalWorkspace", working_dir: "/tmp/empty" },
    autotitle: false,
  });
  try {
    const socket = new WebSocket(`${API.replace("http", "ws")}/sockets/events/${id}`);
    socket.onopen = () => {
      socket.send(JSON.stringify({ type: "auth", session_api_key: key }));
      const content = [{ type: "text", text: prompt }];
      call("POST", `/api/conversations/${id}/events`, { role: "user", content, run: true }).catch(fail);
    };
    let fail;
    let streamed = false;
    await new Promise((resolve, reject) => {
      fail = reject;
      socket.onerror = () => reject(new Error("Agent Canvas closed the connection"));
      socket.onclose = socket.onerror;
      socket.onmessage = ({ data }) => {
        const event = JSON.parse(data);
        if (event.kind === "StreamingDeltaEvent" && event.content) {
          streamed = true;
          say({ text: event.content });
        }
        if (event.kind === "MessageEvent" && event.source === "agent" && !streamed)
          for (const part of event.llm_message.content) if (part.type === "text") say({ text: part.text });
        if (event.kind === "ActionEvent") say({ tool: String(event.tool_name) });
        if (event.kind === "ConversationErrorEvent") reject(new Error(event.detail || event.code));
        if (event.kind === "ConversationStateUpdateEvent" && event.key === "execution_status") {
          if (event.value === "finished") resolve();
          if (event.value === "error" || event.value === "stuck") setTimeout(reject, 500, new Error("Agent Canvas stopped"));
        }
      };
    });
    socket.onclose = null;
    socket.close();
    const { stats } = await call("GET", `/api/conversations/${id}`);
    const used = stats?.usage_to_metrics?.aiuth?.accumulated_token_usage;
    if (used) say({ usage: { input: used.prompt_tokens, output: used.completion_tokens } });
  } finally {
    // Nothing of the conversation stays: every message brings all of it.
    await call("DELETE", `/api/conversations/${id}`).catch(() => {});
  }
}

try {
  const prompt = readFileSync(0, "utf8");
  await start();
  await chat(prompt);
  process.exit(0);
} catch (error) {
  say({ error: error.message });
  process.exit(1);
}
