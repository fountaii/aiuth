// The provider against the real /v1 routes, gateway and CLI adapters. Only the CLIs are pretend.
// Like the gateway's own tests, it needs MongoDB (`bun run db:start`).
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { PassThrough } from "node:stream";
import { APICallError } from "@ai-sdk/provider";
import { generateText, jsonSchema, streamText, tool } from "ai";

import { createDb } from "../../db/src/index";
import { App } from "../../db/src/models/kit.model";
import type { ChatEvent, ChatRequest } from "../../gateway/src/chat";
import { createKit } from "../../gateway/src/index";
import type { Provider, ProviderId } from "../../gateway/src/providers/types";
import { agentChat } from "../../gateway/src/sandbox/agent-run";
import { claudeChat } from "../../gateway/src/sandbox/claude-chat";
import { codexChat } from "../../gateway/src/sandbox/codex-chat";
import type { SandboxDriver } from "../../gateway/src/sandbox/types";
import { type AiuthProvider, createAiuth } from "../src/index";

const redirectUri = "http://localhost:3002/callback";
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** What each CLI prints for one short answer. */
const SCRIPTS: Record<string, object[]> = {
  claude: [
    {
      type: "control_response",
      response: { subtype: "success", request_id: "init", response: { account: { email: "ana@example.com" } } },
    },
    ...["Hello ", "from Claude"].map((text) => ({
      type: "stream_event",
      event: { type: "content_block_delta", delta: { type: "text_delta", text } },
    })),
    { type: "result", stop_reason: "end_turn", usage: { input_tokens: 6, output_tokens: 4 } },
  ],
  codex: [
    { id: 1, result: {} },
    { id: 2, result: { account: { type: "chatgpt" } } },
    { id: 3, result: { thread: { id: "t1" } } },
    { id: 4, result: {} },
    { method: "item/agentMessage/delta", params: { delta: "Hello from Codex" } },
    { method: "turn/completed", params: { turn: { status: "completed" } } },
  ],
  grok: [
    { type: "text", data: "Hello from Grok" },
    { type: "end", usage: { input_tokens: 6, output_tokens: 4 } },
  ],
};
const sent: string[] = [];
const cli = (id: string): SandboxDriver => ({
  name: "docker",
  ensure: async () => {},
  exec: async () => {
    const stdin = new PassThrough();
    stdin.on("data", (data) => sent.push(String(data)));
    const stdout = new PassThrough();
    stdout.end(SCRIPTS[id]?.map((line) => `${JSON.stringify(line)}\n`).join(""));
    return { stdin, stdout, stderr: new PassThrough(), exited: Promise.resolve(0), kill: () => {} };
  },
  stop: async () => {},
  remove: async () => {},
});

type Chat = (request: ChatRequest, signal: AbortSignal) => AsyncGenerator<ChatEvent>;
const pretend = (id: ProviderId, model: string, chat: Chat): Provider => ({
  id,
  start: async ({ state }) => ({
    url: `http://localhost:3000/providers/${id}/callback?${new URLSearchParams({ state, code: "cli" })}`,
    secrets: { verifier: "", nonce: "" },
  }),
  finish: async () => ({
    identity: { subject: `ana_${id}`, label: "ana@example.com", email: "ana@example.com" },
    tokens: { accessToken: "box", expiresAt: new Date("2100-01-01"), scopes: [] },
    planEnabled: true,
  }),
  refresh: () => Promise.reject(new Error("unexpected refresh")),
  revoke: async () => false,
  models: async () => [{ id: model, name: model }],
  chat: async (_access, request, signal) => ({ kind: "events", events: chat(request, signal) }),
});

const database = `oauth_test_ai_sdk_${process.pid}`;
let provider: AiuthProvider;
let connectionId: string;

beforeAll(async () => {
  await createDb({
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ?? `mongodb://root:password@localhost:27018/${database}?authSource=admin`,
  });
  const kit = createKit(
    {
      appName: "aiuth",
      publicUrl: "http://localhost:3000",
      webUrl: "http://localhost:3001",
      vaultKey: Buffer.alloc(32, 7).toString("base64"),
      sandbox: { driver: "off", image: "", idleMinutes: 1 },
    },
    {
      providers: {
        claude: pretend("claude", "claude-sonnet-5-6", (request, signal) =>
          claudeChat(cli("claude"), "box", request, signal),
        ),
        codex: pretend("codex", "gpt-6-luna", (request, signal) =>
          codexChat(cli("codex"), "box", "aiuth", request, signal),
        ),
        grok: pretend("grok", "grok-4.6", (request, signal) => agentChat(cli("grok"), "box", "grok", request, signal)),
      },
    },
  );
  // The routes take their gateway from here, which would otherwise read the server's settings.
  mock.module("../../../apps/server/src/services", () => ({ kit }));
  const { kitRoutes } = await import("../../../apps/server/src/kit-routes");

  const app = await kit.createApp("dev-1", {
    name: "Notepad",
    redirectUris: [redirectUri],
    providers: ["claude", "codex", "grok"],
  });
  let connection: string | undefined;
  for (const id of ["claude", "codex", "grok"] as const) {
    // Adds each provider to the same person, as the app's server would.
    const link = connection ? await kit.createLinkToken(app.clientId, app.clientSecret, connection) : undefined;
    const started = await kit.startConnect(
      { clientId: app.clientId, redirectUri, linkToken: link?.link_token },
      id,
      `/connect?client_id=${app.clientId}`,
    );
    const { url } = await kit.finishConnect(started.flowToken, id, new URL(started.url).searchParams);
    const issued = await kit.exchangeCode({
      code: new URL(url).searchParams.get("code") as string,
      redirectUri,
      clientId: app.clientId,
      clientSecret: app.clientSecret,
    });
    connection = issued.connection_id;
  }
  connectionId = connection as string;
  provider = createAiuth({
    baseURL: "http://localhost:3000/v1",
    clientSecret: app.clientSecret,
    fetch: ((input: string | URL | Request, init?: RequestInit) => kitRoutes.handle(new Request(String(input), init))) as typeof fetch,
  });
});

afterAll(async () => {
  await App.db.dropDatabase();
  await App.db.close();
});

const failure = async (run: () => PromiseLike<unknown>): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected a failure");
};
const MODELS = ["claude-sonnet-5-6", "gpt-6-luna", "grok/grok-4.6"];

test("each model reaches its provider, with settings that Codex would refuse left out", async () => {
  const answers: string[] = [];
  for (const id of MODELS) {
    const { text } = await generateText({
      model: provider(id, { connectionId }),
      instructions: "Be brief.",
      prompt: "hi",
      temperature: 0,
    });
    answers.push(text);
  }
  expect(answers).toEqual(["Hello from Claude", "Hello from Codex", "Hello from Grok"]);
});

test("streamText reads the real stream", async () => {
  const result = streamText({ model: provider("claude-sonnet-5-6", { connectionId }), prompt: "hi" });
  const deltas: string[] = [];
  for await (const delta of result.textStream) deltas.push(delta);
  expect(deltas.filter(Boolean)).toEqual(["Hello ", "from Claude"]);
  expect(await result.usage).toMatchObject({ inputTokens: 6, outputTokens: 4 });
});

test("an unknown connection is refused", async () => {
  const error = await failure(() =>
    generateText({ model: provider("claude-sonnet-5-6", { connectionId: "nobody" }), prompt: "hi" }),
  );
  expect(APICallError.isInstance(error)).toBe(true);
  expect(error).toMatchObject({ statusCode: 401, data: { error: { code: "invalid_token" } } });
});

test("no provider takes the app's tools", async () => {
  const tools = { weather: tool({ inputSchema: jsonSchema<object>({ type: "object", properties: {} }) }) };
  for (const id of MODELS) {
    const error = await failure(() => generateText({ model: provider(id, { connectionId }), prompt: "hi", tools }));
    expect(error).toMatchObject({ statusCode: 400, data: { error: { code: "unsupported_parameter", param: "tools" } } });
  }
});

test("only Claude takes an image in the latest message", async () => {
  const look = (id: string) =>
    generateText({
      model: provider(id, { connectionId }),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "What is this?" },
            { type: "file", data: PIXEL, mediaType: "image/png" },
          ],
        },
      ],
    });
  sent.length = 0;
  expect((await look("claude-sonnet-5-6")).text).toBe("Hello from Claude");
  expect(sent.join("")).toContain(`"media_type":"image/png","data":"${PIXEL}"`);
  for (const id of ["gpt-6-luna", "grok/grok-4.6"]) {
    const error = await failure(() => look(id));
    expect(error).toMatchObject({ statusCode: 400, data: { error: { param: "messages" } } });
  }
});
