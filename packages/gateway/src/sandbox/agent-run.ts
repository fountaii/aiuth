import { createInterface } from "node:readline";

import { CATALOG } from "../catalog";
import type { ChatEvent, ChatRequest, Usage } from "../chat";
import { GatewayError } from "../errors";
import { AGENTS, type AgentId, type Piece } from "./agents";
import type { SandboxDriver, SandboxProcess } from "./types";

const DEFAULT_SYSTEM = "You are a helpful assistant. Answer directly, in the person's language.";
/** Linux takes no argument longer than 128 KB, and some CLIs only take the message that way. */
const MAX_PROMPT = 120_000;

// Runs before the CLI: writes its settings, and joins them with what the CLI saved by itself.
const WRITE_FILES = `const fs = require("fs"), path = require("path");
const merge = (a, b) => {
  if (!b || typeof b !== "object" || Array.isArray(b)) return b;
  const out = a && typeof a === "object" && !Array.isArray(a) ? { ...a } : {};
  for (const key of Object.keys(b)) out[key] = merge(out[key], b[key]);
  return out;
};
for (const [name, content] of Object.entries(JSON.parse(process.env.AIUTH_FILES))) {
  const file = path.join(process.env.HOME, name);
  let text = content;
  if (typeof content !== "string") {
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\\s*\\/\\/.*$/gm, "")); } catch (error) { if (error.code !== "ENOENT") throw error; }
    text = JSON.stringify(merge(saved, content), null, 2);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o600 });
}`;

/** Runs a line of shell in the person's sandbox, from an empty folder and with the CLI's settings. */
export function runAgent(
  driver: SandboxDriver,
  key: string,
  id: AgentId,
  script: string,
  env: Record<string, string> = {},
): Promise<SandboxProcess> {
  const { files, env: own } = AGENTS[id];
  const steps = [...(files ? [`node -e '${WRITE_FILES.replaceAll("'", `'\\''`)}' || exit 97`] : []), "cd /srv", script];
  return driver.exec(key, ["sh", "-c", steps.join("\n")], {
    NO_COLOR: "1",
    NODE_USE_ENV_PROXY: "1",
    NO_PROXY: "localhost,127.0.0.1",
    no_proxy: "localhost,127.0.0.1",
    ...own,
    ...(files ? { AIUTH_FILES: JSON.stringify(files) } : {}),
    ...env,
  });
}

/** Waits for a short command. Its output is only read, never shown to the app. */
export async function agentOutput(
  driver: SandboxDriver,
  key: string,
  id: AgentId,
  script: string,
  env?: Record<string, string>,
) {
  const child = await runAgent(driver, key, id, script, env);
  child.stdin.on("error", () => {});
  child.stdin.end();
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout = (stdout + chunk).slice(-1_000_000)));
  child.stderr.resume();
  const timer = setTimeout(() => child.kill(), 60_000);
  const code = await child.exited;
  clearTimeout(timer);
  return { code, stdout };
}

const reason = (message: string) => message.replace(/\s+/g, " ").trim().slice(0, 500);

/** Says what went wrong in the terms of the API, whichever CLI it came from. */
export function agentError(id: AgentId, message: string): GatewayError {
  const { cli } = CATALOG[id];
  if (/\b429\b|rate.?limit|too many requests|quota|usage limit|limit reached|insufficient|out of credits|\b402\b/i.test(message))
    return new GatewayError(429, "usage_limit_exceeded", reason(message));
  if (/\b401\b|unauthori[sz]ed|(not|no longer) (signed|logged) in|authentication (required|failed|error)|invalid.{0,12}(api.?key|token)|check your api key|api.?key.{0,20}(invalid|expired)|AuthenticationError|missing authentication|sign in to|please (log|sign) ?in/i.test(message))
    return new GatewayError(401, "signed_out", `${cli} is signed out.`);
  return new GatewayError(502, "provider_error", reason(message) || `${cli} stopped before it finished.`);
}

// ------------------------------------------------------------------ Agent Client Protocol
type Option = { value?: string; name?: string; options?: Option[] };
type Session = {
  sessionId: string;
  models?: { currentModelId?: string; availableModels?: { modelId: string; name?: string }[] };
  configOptions?: { id: string; category?: string; options?: Option[] }[];
};
type Update = {
  sessionUpdate?: string;
  content?: { type?: string; text?: string };
  status?: string;
  title?: string;
};
type Rpc = {
  id?: number | string;
  method?: string;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
  params?: { update?: Update; url?: string };
};

/** Speaks ACP with a CLI. Nothing that it asks for, such as a file or a permission, is given. */
export async function connectAcp(
  driver: SandboxDriver,
  key: string,
  id: AgentId,
  command: string,
  options: { signal?: AbortSignal; env?: Record<string, string>; onLine?: (line: string) => void } = {},
) {
  const { signal, onLine } = options;
  const child = await runAgent(driver, key, id, command, options.env);
  const kill = () => child.kill();
  if (signal?.aborted) kill();
  signal?.addEventListener("abort", kill, { once: true });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-2000)));
  child.stdin.on("error", () => {});
  const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

  const waiting = new Map<number, (message: Rpc) => void>();
  const gone: Rpc = { error: { message: "" } };
  let ended = false;
  let onUpdate: ((update: Update) => void) | undefined;
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    onLine?.(line);
    let message: Rpc;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.method && message.id !== undefined)
      return void send(
        message.method === "session/request_permission"
          ? { id: message.id, result: { outcome: { outcome: "cancelled" } } }
          : { id: message.id, error: { code: -32601, message: "Not available" } },
      );
    if (message.method === "session/update" && message.params?.update) return onUpdate?.(message.params.update);
    if (typeof message.id === "number") {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  const end = () => {
    ended = true;
    for (const answer of waiting.values()) answer(gone);
    waiting.clear();
  };
  lines.on("close", end);
  void child.exited.then(end);

  let serial = 0;
  const call = async <T>(method: string, params: object): Promise<T> => {
    const message = await new Promise<Rpc>((resolve) => {
      if (ended) return resolve(gone);
      const number = ++serial;
      waiting.set(number, resolve);
      send({ id: number, method, params });
    });
    if (message === gone) {
      if (!signal?.aborted) console.error(`${id} closed during ${method}:`, stderr);
      throw new GatewayError(502, "stream_interrupted", `${CATALOG[id].cli} closed before it answered.`);
    }
    if (message.error) {
      if (message.error.code === -32000) throw new GatewayError(401, "signed_out", `${CATALOG[id].cli} is signed out.`);
      const detail = message.error.data ? ` ${JSON.stringify(message.error.data)}` : "";
      throw agentError(id, `${message.error.message ?? ""}${detail}`);
    }
    return message.result as T;
  };
  const close = () => {
    signal?.removeEventListener("abort", kill);
    child.stdin.end();
    child.kill();
  };
  try {
    await call("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "aiuth", title: "aiuth", version: "1.0.0" },
    });
  } catch (error) {
    close();
    throw error;
  }
  return {
    call,
    close,
    newSession: () => call<Session>("session/new", { cwd: "/srv", mcpServers: [] }),
    onUpdate: (listener: (update: Update) => void) => (onUpdate = listener),
  };
}

const flat = (options: Option[] = []): Option[] =>
  options.flatMap((option) => (option.options ? flat(option.options) : [option]));

function modelsOf(session: Session) {
  const option = session.configOptions?.find((item) => item.category === "model" || item.id === "model");
  const list = option
    ? flat(option.options).map((item) => ({ id: item.value ?? "", name: item.name ?? item.value ?? "" }))
    : (session.models?.availableModels ?? []).map((item) => ({ id: item.modelId, name: item.name ?? item.modelId }));
  return { option, list: list.filter((item) => item.id) };
}

// ------------------------------------------------------------------ status and models
export async function agentSignedIn(driver: SandboxDriver, key: string, id: AgentId): Promise<boolean> {
  const { signedIn } = AGENTS[id];
  if (typeof signedIn === "string") return (await agentOutput(driver, key, id, signedIn)).code === 0;
  let agent: Awaited<ReturnType<typeof connectAcp>> | undefined;
  try {
    agent = await connectAcp(driver, key, id, signedIn.acp, { signal: AbortSignal.timeout(45_000) });
    return Boolean((await agent.newSession()).sessionId);
  } catch (error) {
    if (error instanceof GatewayError) return false;
    throw error;
  } finally {
    agent?.close();
  }
}

type Model = { id: string; name: string };
const lists = new Map<string, { until: number; list: Promise<Model[]> }>();

/** Model lists that the providers publish for everyone, so they are fetched here and shared. */
function publicModels(url: string): Promise<Model[]> {
  const known = lists.get(url);
  if (known && known.until > Date.now()) return known.list;
  const list = (async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new GatewayError(502, "provider_error", "The provider didn't list its models.");
    const { data } = (await response.json()) as {
      data: { id: string; name?: string; architecture?: { output_modalities?: string[] } }[];
    };
    return data
      .filter((model) => model.architecture?.output_modalities?.includes("text") ?? true)
      .filter((model) => !model.id.endsWith(":batch"))
      .map((model) => ({ id: model.id, name: model.name ?? model.id }));
  })();
  lists.set(url, { until: Date.now() + 10 * 60_000, list });
  list.catch(() => lists.delete(url));
  return list;
}

export async function agentModels(driver: SandboxDriver, key: string, id: AgentId): Promise<Model[]> {
  const { models } = AGENTS[id];
  if ("url" in models)
    return (await publicModels(models.url)).map((model) => ({ ...model, id: models.suffix?.(model.id) ?? model.id }));
  if (!(await agentSignedIn(driver, key, id)))
    throw new GatewayError(401, "signed_out", `${CATALOG[id].cli} is signed out.`);
  if ("run" in models)
    return (await agentOutput(driver, key, id, models.run)).stdout
      .split("\n")
      .flatMap((line) => line.match(models.line)?.[1] ?? [])
      .map((model) => ({ id: model, name: model }));
  const agent = await connectAcp(driver, key, id, models.acp, { signal: AbortSignal.timeout(45_000) });
  try {
    return modelsOf(await agent.newSession()).list;
  } finally {
    agent.close();
  }
}

// ------------------------------------------------------------------ chat
const JOINER = "\u2060";

/**
 * One message with the whole conversation, which is what every CLI accepts.
 *
 * CLIs read some messages as orders: `/run` and `!` at the start run a command, and `@file` pastes
 * that file, even with all tools off. So the message always starts with a line of ours, and each
 * `@` is followed by an invisible character that no file name has. The answer comes back without it.
 */
export function agentPrompt(request: ChatRequest): string {
  const plain = (content: string | { type: string; text?: string }[] | null | undefined) =>
    typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n");
  const system: string[] = [];
  const turns: string[] = [];
  const last = request.messages.at(-1);
  if (last?.role !== "user")
    throw new GatewayError(400, "invalid_request", "The last message must come from the user.", "messages");
  for (const message of request.messages) {
    if (Array.isArray(message.content) && message.content.some((part) => part.type !== "text"))
      throw new GatewayError(400, "unsupported_parameter", "This provider only accepts text.", "messages");
    if (message.role === "system" || message.role === "developer") system.push(plain(message.content));
    else if (message !== last) {
      const who = message.role === "user" ? "User" : message.role === "assistant" ? "Assistant" : "Tool";
      turns.push(`${who}: ${plain(message.content)}`);
    }
  }
  const format = request.response_format;
  if (format?.type === "json_object") system.push("Respond with a valid JSON object only, without markdown fences.");
  if (format?.type === "json_schema")
    system.push(
      `Respond only with JSON that follows this JSON Schema, without markdown fences:\n${JSON.stringify(format.json_schema.schema ?? {})}`,
    );
  const text = [
    `Instructions:\n${system.map((item) => item.trim()).filter(Boolean).join("\n\n") || DEFAULT_SYSTEM}`,
    ...(turns.length ? [`Previous conversation:\n${turns.join("\n\n")}`] : []),
    `Respond to this message from the user:\n${plain(last.content)}`,
  ]
    .join("\n\n")
    .replaceAll("\0", "")
    .replaceAll("@", `@${JOINER}`);
  if (Buffer.byteLength(text) > MAX_PROMPT)
    throw new GatewayError(400, "context_length_exceeded", "This conversation is too long for this provider.", "messages");
  return text;
}

/** The model goes to a command, so it can't look like one of the command's options. */
const MODEL = /^[\w~$][\w.:/@~+|()-]{0,199}$/;

export async function* agentChat(
  driver: SandboxDriver,
  key: string,
  id: AgentId,
  request: ChatRequest,
  signal: AbortSignal,
  env: Record<string, string> = {},
): AsyncGenerator<ChatEvent> {
  const { cli } = CATALOG[id];
  if (request.tools?.length)
    throw new GatewayError(400, "unsupported_parameter", `${cli} doesn't accept tools from the app.`, "tools");
  if (!MODEL.test(request.model))
    throw new GatewayError(400, "model_not_found", "This isn't the name of a model.", "model");
  const prompt = agentPrompt(request);
  const { chat } = AGENTS[id];
  const pieces = chat.acp
    ? askAcp(driver, key, id, chat.acp, request, prompt, signal, env)
    : askOnce(driver, key, id, request, prompt, signal, env);

  let answered = false;
  let usage: Usage | undefined;
  for await (const piece of pieces) {
    if (!piece) continue;
    if ("tool" in piece) {
      // Its settings should have made this impossible. The app gets nothing that came from a tool.
      console.error(`${id} tried to use a tool (${piece.tool}), so the answer was stopped`);
      throw new GatewayError(502, "tool_blocked", `${cli} tried to use a tool, so the answer was stopped.`);
    }
    if ("error" in piece) throw agentError(id, piece.error);
    if ("usage" in piece) {
      usage = piece.usage;
      continue;
    }
    const delta = piece.text.replaceAll(JOINER, "");
    if (!delta) continue;
    answered = true;
    yield { type: "text", delta };
  }
  if (signal.aborted) return;
  if (!answered) throw new GatewayError(502, "provider_error", `${cli} didn't answer.`);
  yield { type: "done", finish: "stop", usage };
}

async function* askAcp(
  driver: SandboxDriver,
  key: string,
  id: AgentId,
  command: string,
  request: ChatRequest,
  prompt: string,
  signal: AbortSignal,
  env: Record<string, string>,
): AsyncGenerator<Piece> {
  const { chat } = AGENTS[id];
  const agent = await connectAcp(driver, key, id, command, { signal, env: { MODEL: request.model, ...env } });
  try {
    const session = await agent.newSession();
    const { sessionId } = session;
    const set = (configId: string, value: string) =>
      agent.call("session/set_config_option", { sessionId, configId, value });
    if (chat.mode) await agent.call("session/set_mode", { sessionId, modeId: chat.mode });
    if (!command.includes("$MODEL")) {
      const { option, list } = modelsOf(session);
      if (!list.some((model) => model.id === request.model))
        throw new GatewayError(
          400,
          "model_not_found",
          `${CATALOG[id].cli} doesn't have this model. It has: ${list.slice(0, 20).map((model) => model.id).join(", ")}`,
          "model",
        );
      if (option) await set(option.id, request.model);
      else await agent.call("session/set_model", { sessionId, modelId: request.model });
    }
    if (request.reasoning_effort) {
      const effort = session.configOptions?.find((option) => option.category === "thought_level");
      if (!flat(effort?.options).some((option) => option.value === request.reasoning_effort))
        throw new GatewayError(400, "unsupported_parameter", "This model doesn't have that reasoning_effort.", "reasoning_effort");
      await set((effort as { id: string }).id, request.reasoning_effort);
    }

    const queue: Piece[] = [];
    let wake = () => {};
    agent.onUpdate((update) => {
      if (update.sessionUpdate === "agent_message_chunk" && update.content?.type === "text")
        queue.push({ text: update.content.text ?? "" });
      else if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
        // A CLI that refuses its tools still announces them. Only one that worked is a problem.
        if (!chat.refuses || update.status === "completed") queue.push({ tool: update.title ?? "tool" });
      } else return;
      wake();
    });
    type Result = { stopReason?: string; usage?: { inputTokens?: number; outputTokens?: number; cachedReadTokens?: number } };
    let settled: { result?: Result; error?: unknown } | undefined;
    void agent
      .call<Result>("session/prompt", { sessionId, prompt: [{ type: "text", text: prompt }] })
      .then(
        (result) => (settled = { result }),
        (error) => (settled = { error }),
      )
      .finally(() => wake());
    for (;;) {
      while (queue.length) yield queue.shift();
      if (settled) break;
      await new Promise<void>((resolve) => {
        wake = resolve;
        if (queue.length || settled) resolve();
      });
    }
    if (settled.error) throw settled.error;
    const { stopReason, usage } = settled.result ?? {};
    if (stopReason === "refusal")
      throw new GatewayError(502, "content_filter", `${CATALOG[id].cli} refused this message.`);
    if (usage) yield { usage: { input: (usage.inputTokens ?? 0) + (usage.cachedReadTokens ?? 0), output: usage.outputTokens ?? 0 } };
  } finally {
    agent.close();
  }
}

async function* askOnce(
  driver: SandboxDriver,
  key: string,
  id: AgentId,
  request: ChatRequest,
  prompt: string,
  signal: AbortSignal,
  env: Record<string, string>,
): AsyncGenerator<Piece> {
  if (request.reasoning_effort)
    throw new GatewayError(400, "unsupported_parameter", "This provider doesn't have reasoning_effort.", "reasoning_effort");
  const { run, read, skip } = AGENTS[id].chat;
  const child = await runAgent(driver, key, id, run as string, { MODEL: request.model, ...env });
  const kill = () => child.kill();
  if (signal.aborted) kill();
  signal.addEventListener("abort", kill, { once: true });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-4000)));
  child.stdin.on("error", () => {});
  child.stdin.end(prompt);
  try {
    if (read === "text") {
      child.stdout.setEncoding("utf8");
      let start: string | undefined = "";
      for await (const chunk of child.stdout as AsyncIterable<string>) {
        if (start === undefined) {
          yield { text: chunk };
          continue;
        }
        start += chunk;
        // What the CLI says about itself comes in whole lines, before the first line of the answer.
        for (;;) {
          const end = start.indexOf("\n");
          if (end < 0) break;
          const line = start.slice(0, end);
          if (line.trim() && !skip?.test(line)) {
            yield { text: start };
            start = undefined;
            break;
          }
          start = start.slice(end + 1);
        }
      }
      if (start?.trim() && !skip?.test(start)) yield { text: start };
    } else {
      for await (const line of createInterface({ input: child.stdout })) {
        const json = line.startsWith("data: ") ? line.slice(6) : line;
        let value: unknown;
        try {
          value = JSON.parse(json);
        } catch {
          continue;
        }
        const pieces = read?.(value);
        yield* Array.isArray(pieces) ? pieces : [pieces];
      }
    }
    const code = await child.exited;
    if (code !== 0 && !signal.aborted) throw agentError(id, stderr || `${CATALOG[id].cli} exited with ${code}.`);
  } finally {
    signal.removeEventListener("abort", kill);
    child.kill();
  }
}
