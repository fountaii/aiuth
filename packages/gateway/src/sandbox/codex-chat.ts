import { createInterface } from "node:readline";

import type { ChatEvent, ChatRequest, Usage } from "../chat";
import { GatewayError } from "../errors";
import { toResponsesRequest } from "../responses";
import type { SandboxDriver } from "./types";

type Message = {
  id?: number;
  method?: string;
  result?: unknown;
  error?: { message?: string };
  params?: {
    delta?: string;
    tokenUsage?: { total?: { inputTokens?: number; outputTokens?: number } };
    turn?: { status: string; error?: { message?: string; codexErrorInfo?: unknown } };
  };
};

// The sandbox holds the person's login. An app only gets answers from the model: nothing that
// reads files, runs commands or reaches the person's connected services.
const NO_TOOLS = [
  ...[
    "shell_tool",
    "unified_exec",
    "apps",
    "plugins",
    "multi_agent",
    "browser_use",
    "computer_use",
    "in_app_browser",
    "image_generation",
    "view_image",
  ].map((feature) => `features.${feature}=false`),
  'web_search="disabled"',
];

/** A short conversation with Codex app-server, signed in by `codex login`. */
async function connect(driver: SandboxDriver, key: string, appName: string, signal?: AbortSignal) {
  const child = await driver.exec(key, [
    ...["codex", "app-server", "--listen", "stdio://"],
    ...NO_TOOLS.flatMap((value) => ["-c", value]),
  ]);
  const kill = () => child.kill();
  signal?.addEventListener("abort", kill, { once: true });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-2000)));
  child.stdin.on("error", () => {});
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  let serial = 0;

  const next = async (): Promise<Message> => {
    for (;;) {
      const line = await lines.next();
      if (line.done) {
        if (!signal?.aborted) console.error("codex app-server ended early:", stderr);
        throw new GatewayError(502, "stream_interrupted", "Codex closed before it answered.");
      }
      try {
        return JSON.parse(line.value);
      } catch {}
    }
  };
  const call = async <T>(method: string, params: object): Promise<T> => {
    const id = ++serial;
    send({ method, id, params });
    for (;;) {
      const message = await next();
      if (message.id !== id || message.method) continue;
      if (message.error)
        throw new GatewayError(502, "provider_error", message.error.message ?? "Codex refused the request.");
      return message.result as T;
    }
  };
  const close = () => {
    signal?.removeEventListener("abort", kill);
    child.stdin.end();
    child.kill();
  };
  try {
    await call("initialize", {
      clientInfo: {
        name: appName.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
        title: appName,
        version: "0.1.0",
      },
    });
    send({ method: "initialized", params: {} });
    const { account } = await call<{ account: unknown }>("account/read", {});
    if (!account) throw new GatewayError(401, "signed_out", "Codex is signed out.");
  } catch (error) {
    close();
    throw error;
  }
  return { call, next, close };
}

export type CodexAccountInfo = {
  userId?: string;
  email?: string;
  name?: string;
  username?: string;
  plan?: string;
};

/** Reads identity claims from `~/.codex/auth.json` (OIDC id_token) and `codex app-server`. */
export async function codexIdentity(
  driver: SandboxDriver,
  key: string,
  appName: string,
): Promise<CodexAccountInfo> {
  const info: CodexAccountInfo = {};
  // The email decides whose account this is, so one that OpenAI hasn't confirmed is ignored.
  let unconfirmedEmail = false;
  try {
    const child = await driver.exec(key, [
      "node",
      "-e",
      `const fs=require("fs");try{const a=JSON.parse(fs.readFileSync(process.env.HOME+"/.codex/auth.json","utf8"));const t=a.tokens?.id_token||a.id_token;if(t){const p=JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString("utf8"));process.stdout.write(JSON.stringify(p));}}catch{}`,
    ]);
    child.stdin.end();
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.resume();
    await child.exited;
    if (stdout) {
      const claims = JSON.parse(stdout) as Record<string, unknown>;
      const auth = (claims["https://api.openai.com/auth"] ?? {}) as Record<string, unknown>;
      if (typeof claims.sub === "string") info.userId = claims.sub;
      if (typeof auth.chatgpt_user_id === "string") info.userId ??= auth.chatgpt_user_id;
      unconfirmedEmail = claims.email_verified === false;
      if (typeof claims.email === "string" && !unconfirmedEmail) info.email = claims.email;
      if (typeof claims.name === "string" && claims.name.trim()) info.name = claims.name.trim();
      if (typeof claims.preferred_username === "string" && claims.preferred_username.trim())
        info.username = claims.preferred_username.trim();
      if (typeof auth.chatgpt_plan_type === "string") info.plan = auth.chatgpt_plan_type;
    }
  } catch {}

  if (!info.email || !info.plan || !info.userId) {
    try {
      const codex = await connect(driver, key, appName, AbortSignal.timeout(15_000));
      try {
        const reply = await codex.call<{
          userId?: string | null;
          account?: { type?: string; email?: string | null; planType?: string | null } | null;
        }>("account/read", {});
        if (reply.userId) info.userId ??= reply.userId;
        if (reply.account?.email && !unconfirmedEmail) info.email ??= reply.account.email;
        if (reply.account?.planType) info.plan ??= reply.account.planType;
      } finally {
        codex.close();
      }
    } catch {}
  }

  if (info.email) {
    const handle = info.email.split("@")[0];
    info.username ??= handle;
    info.name ??= handle;
  }
  return info;
}

export async function codexModels(driver: SandboxDriver, key: string, appName: string) {
  const codex = await connect(driver, key, appName);
  try {
    const { data } = await codex.call<{
      data: { model: string; displayName: string; hidden: boolean }[];
    }>("model/list", {});
    return data
      .filter((model) => !model.hidden)
      .map((model) => ({ id: model.model, name: model.displayName }));
  } finally {
    codex.close();
  }
}

type Item = { role?: string; content?: string | { type: string; text?: string }[] };

export async function* codexChat(
  driver: SandboxDriver,
  key: string,
  appName: string,
  request: ChatRequest,
  signal: AbortSignal,
): AsyncGenerator<ChatEvent> {
  if (request.tools?.length)
    throw new GatewayError(400, "unsupported_parameter", "Codex through the CLI doesn't accept tools from the app.", "tools");
  const { input, instructions } = toResponsesRequest(request);
  const items = input as Item[];
  const last = items.pop();
  const parts = typeof last?.content === "string" ? [{ type: "input_text", text: last.content }] : last?.content;
  if (last?.role !== "user" || !parts?.every((part) => part.type === "input_text"))
    throw new GatewayError(400, "invalid_request", "The last message must come from the user and contain only text.", "messages");

  const format = request.response_format;
  const codex = await connect(driver, key, appName, signal);
  try {
    const { thread } = await codex.call<{ thread: { id: string } }>("thread/start", {
      model: request.model,
      cwd: "/srv", // empty, so no project instructions get in
      approvalPolicy: "never",
      sandbox: "read-only",
      ephemeral: true,
      // Replaces "You are a coding agent": the app decides what this conversation is about.
      baseInstructions: "You are a helpful assistant. Answer directly, in the person's language.",
      ...(instructions ? { developerInstructions: instructions } : {}),
    });
    if (items.length)
      await codex.call("thread/inject_items", {
        threadId: thread.id,
        items: items.map((item) =>
          item.role && typeof item.content === "string"
            ? {
                type: "message",
                role: item.role,
                content: [
                  { type: item.role === "assistant" ? "output_text" : "input_text", text: item.content },
                ],
              }
            : { type: "message", ...item },
        ),
      });
    await codex.call("turn/start", {
      threadId: thread.id,
      input: parts.map((part) => ({ type: "text", text: part.text ?? "" })),
      ...(request.reasoning_effort ? { effort: request.reasoning_effort } : {}),
      ...(format?.type === "json_schema" ? { outputSchema: format.json_schema.schema } : {}),
    });
    let usage: Usage | undefined;
    for (;;) {
      const { method, params } = await codex.next();
      if (method === "item/agentMessage/delta" && params?.delta)
        yield { type: "text", delta: params.delta };
      else if (method === "thread/tokenUsage/updated") {
        const total = params?.tokenUsage?.total;
        usage = { input: total?.inputTokens ?? 0, output: total?.outputTokens ?? 0 };
      } else if (method === "turn/completed") {
        const turn = params?.turn;
        if (turn?.status !== "completed") {
          const limit = turn?.error?.codexErrorInfo === "usageLimitExceeded";
          throw new GatewayError(
            limit ? 429 : 502,
            limit ? "usage_limit_exceeded" : "provider_error",
            turn?.error?.message ?? "Codex stopped before it finished.",
          );
        }
        yield { type: "done", finish: "stop", usage };
        return;
      }
    }
  } finally {
    codex.close();
  }
}
