import { createInterface } from "node:readline";

import type { ChatEvent, ChatRequest, Usage } from "../chat";
import { GatewayError } from "../errors";
import type { SandboxDriver } from "./types";

type ControlModel = {
  value: string;
  resolvedModel?: string;
  displayName?: string;
  overflow?: boolean;
};

type ControlAccount = {
  email?: string;
  apiKeySource?: string;
  tokenSource?: string;
};

type InitResponse = {
  models?: ControlModel[];
  account?: ControlAccount;
};

type StreamLine = {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  stop_reason?: string | null;
  api_error_status?: number | null;
  usage?: {
    input_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
    output_tokens?: number;
  };
  response?: {
    subtype?: string;
    request_id?: string;
    response?: InitResponse;
    error?: string;
  };
  event?: {
    type?: string;
    delta?: { type?: string; text?: string };
  };
};

export type ClaudeAuthStatus = {
  loggedIn: boolean;
  email?: string;
  orgId?: string;
  orgName?: string;
  subscriptionType?: string;
  planTier?: string;
};

const EFFORT_LEVELS = new Set(["low", "medium", "high", "xhigh", "max"]);
const DEFAULT_SYSTEM =
  "You are a helpful assistant. Answer directly, in the person's language.";

// The sandbox holds the person's login. An app only gets answers from the model: no built-in tools,
// no skills, no MCP servers, no project files or saved sessions.
const BASE_ARGS = [
  "-p",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--verbose",
  "--include-partial-messages",
  "--tools",
  "",
  "--no-session-persistence",
  "--disable-slash-commands",
  "--strict-mcp-config",
  "--permission-mode",
  "dontAsk",
  "--permission-prompts",
  "none",
  "--safe-mode",
];

// Without this, "@/some/file" in a message makes the CLI paste that file into the prompt, tools or
// no tools. An app could then ask for the person's saved login and read it in the answer.
const NO_FILE_MENTIONS = { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" };

const plain = (content: string | { text: string }[] | null | undefined) =>
  typeof content === "string" ? content : (content ?? []).map((part) => part.text).join("");

/** Reads `claude auth status` inside the person's sandbox. */
export async function claudeStatus(
  driver: SandboxDriver,
  key: string,
  env?: Record<string, string>,
): Promise<ClaudeAuthStatus> {
  const child = await driver.exec(key, ["claude", "auth", "status"], env);
  child.stdin.end();
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.resume();
  const code = await child.exited;
  try {
    const parsed = JSON.parse(stdout) as Partial<ClaudeAuthStatus>;
    return {
      loggedIn: code === 0 && parsed.loggedIn !== false,
      email: typeof parsed.email === "string" ? parsed.email : undefined,
      orgId: typeof parsed.orgId === "string" ? parsed.orgId : undefined,
      orgName: typeof parsed.orgName === "string" ? parsed.orgName : undefined,
      subscriptionType:
        typeof parsed.subscriptionType === "string" ? parsed.subscriptionType : undefined,
      planTier: typeof parsed.planTier === "string" ? parsed.planTier : undefined,
    };
  } catch {
    return { loggedIn: code === 0 };
  }
}

async function connect(
  driver: SandboxDriver,
  key: string,
  extraArgs: string[],
  signal?: AbortSignal,
  env?: Record<string, string>,
) {
  // Run from /srv (empty) so no workspace files or CLAUDE.md can leak into the prompt.
  const child = await driver.exec(
    key,
    ["sh", "-c", 'cd /srv && exec claude "$@"', "claude", ...BASE_ARGS, ...extraArgs],
    { ...env, ...NO_FILE_MENTIONS },
  );
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-2000)));
  child.stdin.on("error", () => {});
  const send = (message: object) => {
    if (!child.stdin.writableEnded) child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const abort = () => {
    send({
      type: "control_request",
      request_id: "abort",
      request: { subtype: "interrupt" },
    });
    child.stdin.end();
    child.kill();
  };
  signal?.addEventListener("abort", abort, { once: true });

  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async (): Promise<StreamLine | undefined> => {
    for (;;) {
      const line = await lines.next();
      if (line.done) return undefined;
      try {
        return JSON.parse(line.value) as StreamLine;
      } catch {}
    }
  };
  const close = () => {
    signal?.removeEventListener("abort", abort);
    child.stdin.end();
    child.kill();
  };

  try {
    send({
      type: "control_request",
      request_id: "init",
      request: { subtype: "initialize" },
    });
    let init: InitResponse | undefined;
    for (;;) {
      const message = await next();
      if (!message) {
        if (!signal?.aborted) console.error("claude cli ended before initialize:", stderr);
        throw new GatewayError(502, "stream_interrupted", "Claude closed before it started.");
      }
      if (message.type === "control_response" && message.response?.request_id === "init") {
        if (message.response.subtype !== "success")
          throw new GatewayError(
            502,
            "provider_error",
            message.response.error ?? "Claude refused to start.",
          );
        init = message.response.response;
        break;
      }
    }
    const account = init?.account;
    const signedIn = Boolean(
      account?.email ||
        account?.apiKeySource ||
        (account?.tokenSource && account.tokenSource !== "none"),
    );
    if (!signedIn) throw new GatewayError(401, "signed_out", "Claude is signed out.");
    return { init, send, next, endInput: () => child.stdin.end(), close };
  } catch (error) {
    close();
    throw error;
  }
}

export async function claudeModels(
  driver: SandboxDriver,
  key: string,
  env?: Record<string, string>,
) {
  const claude = await connect(driver, key, [], AbortSignal.timeout(30_000), env);
  try {
    const raw = claude.init?.models ?? [];
    const primary = raw.filter((model) => model.value !== "default" && !model.overflow);
    const chosen = primary.length ? primary : raw.filter((model) => model.value !== "default");
    const seen = new Set<string>();
    const list: { id: string; name: string }[] = [];
    for (const model of chosen) {
      const id = model.resolvedModel || model.value;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      list.push({ id, name: model.displayName || id });
    }
    return list;
  } finally {
    claude.close();
  }
}

type AnthropicContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
  | { type: "image"; source: { type: "url"; url: string } };

function toAnthropicUserBlocks(
  content: Extract<ChatRequest["messages"][number], { role: "user" }>["content"],
): AnthropicContentBlock[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return content.map((part): AnthropicContentBlock => {
    if (part.type === "text") return { type: "text", text: part.text };
    if (part.type === "image_url") {
      const url = part.image_url.url;
      const dataUri = url.match(/^data:([^;]+);base64,(.+)$/s);
      if (dataUri)
        return {
          type: "image",
          source: { type: "base64", media_type: dataUri[1] as string, data: dataUri[2] as string },
        };
      return { type: "image", source: { type: "url", url } };
    }
    throw new GatewayError(
      400,
      "unsupported_parameter",
      "Claude through the CLI doesn't accept file attachments on this route.",
      "messages",
    );
  });
}

function buildPrompt(request: ChatRequest) {
  const systemParts: string[] = [];
  const history: { role: string; text: string }[] = [];
  const turns: ChatRequest["messages"] = [];

  for (const message of request.messages) {
    if (message.role === "system" || message.role === "developer") {
      const text = plain(message.content).trim();
      if (text) systemParts.push(text);
    } else {
      turns.push(message);
    }
  }

  const last = turns.pop();
  if (!last || last.role !== "user")
    throw new GatewayError(
      400,
      "invalid_request",
      "The last message must come from the user.",
      "messages",
    );

  for (const prior of turns) {
    if (prior.role === "user") {
      const text =
        typeof prior.content === "string"
          ? prior.content
          : prior.content
              .map((part) => (part.type === "text" ? part.text : "[attachment]"))
              .join("\n");
      history.push({ role: "User", text });
    } else if (prior.role === "assistant") {
      const text = plain(prior.content);
      if (text) history.push({ role: "Assistant", text });
    } else if (prior.role === "tool") {
      history.push({ role: "Tool", text: plain(prior.content) });
    }
  }

  const lastBlocks = toAnthropicUserBlocks(last.content);
  let userContent: string | AnthropicContentBlock[];
  if (history.length === 0) {
    userContent =
      lastBlocks.length === 1 && lastBlocks[0]?.type === "text" ? lastBlocks[0].text : lastBlocks;
  } else {
    const transcript = history
      .map((entry) => `${entry.role}: ${entry.text}`)
      .join("\n\n");
    const prefix = `Previous conversation:\n${transcript}\n\nRespond to the latest user message below:\n`;
    userContent =
      lastBlocks.length === 1 && lastBlocks[0]?.type === "text"
        ? `${prefix}${lastBlocks[0].text}`
        : [{ type: "text", text: prefix }, ...lastBlocks];
  }

  if (request.response_format?.type === "json_object")
    systemParts.push("Respond with a valid JSON object only, without markdown fences.");

  const systemPrompt = systemParts.length ? systemParts.join("\n\n") : DEFAULT_SYSTEM;
  return { systemPrompt, userContent };
}

export async function* claudeChat(
  driver: SandboxDriver,
  key: string,
  request: ChatRequest,
  signal: AbortSignal,
  env?: Record<string, string>,
): AsyncGenerator<ChatEvent> {
  if (request.tools?.length)
    throw new GatewayError(
      400,
      "unsupported_parameter",
      "Claude through the CLI doesn't accept tools from the app.",
      "tools",
    );
  if (request.reasoning_effort && !EFFORT_LEVELS.has(request.reasoning_effort))
    throw new GatewayError(
      400,
      "unsupported_parameter",
      'Use "low", "medium", "high", "xhigh" or "max" for reasoning_effort.',
      "reasoning_effort",
    );

  const { systemPrompt, userContent } = buildPrompt(request);
  const args = ["--model", request.model, "--system-prompt", systemPrompt];
  if (request.reasoning_effort) args.push("--effort", request.reasoning_effort);
  if (request.response_format?.type === "json_schema" && request.response_format.json_schema.schema)
    args.push("--json-schema", JSON.stringify(request.response_format.json_schema.schema));

  const claude = await connect(driver, key, args, signal, env);
  try {
    claude.send({ type: "user", message: { role: "user", content: userContent } });
    claude.endInput();

    let emittedText = false;
    for (;;) {
      const message = await claude.next();
      if (!message) {
        if (signal.aborted) return;
        throw new GatewayError(502, "stream_interrupted", "Claude closed before it answered.");
      }
      if (
        message.type === "stream_event" &&
        message.event?.type === "content_block_delta" &&
        message.event.delta?.type === "text_delta" &&
        message.event.delta.text
      ) {
        emittedText = true;
        yield { type: "text", delta: message.event.delta.text };
      } else if (message.type === "result") {
        if (message.is_error) {
          const status = message.api_error_status;
          const detail = message.result?.trim() || "Claude stopped before it finished.";
          if (status === 401) throw new GatewayError(401, "signed_out", detail);
          if (status === 429) throw new GatewayError(429, "rate_limit_exceeded", detail);
          if (status === 400) throw new GatewayError(400, "invalid_request", detail);
          throw new GatewayError(502, "provider_error", detail);
        }
        if (!emittedText) {
          if (message.structured_output !== undefined)
            yield { type: "text", delta: JSON.stringify(message.structured_output) };
          else if (typeof message.result === "string" && message.result)
            yield { type: "text", delta: message.result };
        }
        const usage: Usage | undefined = message.usage
          ? {
              input:
                (message.usage.input_tokens ?? 0) +
                (message.usage.cache_creation_input_tokens ?? 0) +
                (message.usage.cache_read_input_tokens ?? 0),
              output: message.usage.output_tokens ?? 0,
            }
          : undefined;
        const finish =
          message.stop_reason === "max_tokens"
            ? "length"
            : message.stop_reason === "refusal"
              ? "content_filter"
              : "stop";
        yield { type: "done", finish, usage };
        return;
      }
    }
  } finally {
    claude.close();
  }
}
