import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { APICallError, LoadAPIKeyError, LoadSettingError, NoSuchModelError } from "@ai-sdk/provider";
import { generateText, jsonSchema, Output, streamText } from "ai";

import { aiuth, createAiuth } from "../src/index";

type Hit = { method: string; path: string; headers: Headers; body: any };
const hits: Hit[] = [];
let reply: () => Response;

const completion = (content: string) =>
  Response.json({
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "claude-sonnet-5-6",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 },
  });
const sse = (...frames: object[]) =>
  new Response(`${frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("")}data: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
const chunk = (delta: object, finish: string | null = null) => ({
  id: "chatcmpl-1",
  object: "chat.completion.chunk",
  created: 1,
  model: "claude-sonnet-5-6",
  choices: [{ index: 0, delta, finish_reason: finish }],
  usage: null,
});
const refusal = (status: number, code: string, message: string) =>
  Response.json({ error: { message, type: "invalid_request_error", param: null, code } }, { status });

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    hits.push({ method: request.method, path: pathname, headers: request.headers, body: await request.json() });
    return reply();
  },
});
const baseURL = `http://127.0.0.1:${server.port}/v1`;
const provider = createAiuth({ baseURL, clientSecret: "sec_test" });

beforeEach(() => {
  hits.length = 0;
  reply = () => completion("Hello");
});
afterAll(() => server.stop(true));

const failure = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected a failure");
};

describe("requests", () => {
  test("generateText sends the secret and says whose account to use", async () => {
    const { text, usage, warnings } = await generateText({
      model: provider("claude/claude-sonnet-5-6", { connectionId: "con_ana" }),
      prompt: "hi",
    });
    expect(text).toBe("Hello");
    expect(usage).toMatchObject({ inputTokens: 6, outputTokens: 4 });
    expect(warnings).toEqual([]);
    expect(hits).toHaveLength(1);
    const [hit] = hits as [Hit];
    expect([hit.method, hit.path]).toEqual(["POST", "/v1/chat/completions"]);
    expect(hit.headers.get("authorization")).toBe("Bearer sec_test");
    expect(hit.headers.get("x-connection-id")).toBe("con_ana");
    expect(hit.body).toEqual({
      model: "claude/claude-sonnet-5-6",
      messages: [{ role: "user", content: "hi" }],
    });
  });

  test("streamText gives the text as it arrives, and the usage", async () => {
    reply = () =>
      sse(
        chunk({ role: "assistant", content: "" }),
        chunk({ content: "Hel" }),
        chunk({ content: "lo" }),
        chunk({}, "stop"),
        { ...chunk({}), choices: [], usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 } },
      );
    const result = streamText({
      model: provider("claude-sonnet-5-6", { connectionId: "con_ana" }),
      prompt: "hi",
    });
    const deltas: string[] = [];
    for await (const delta of result.textStream) deltas.push(delta);
    expect(deltas.filter(Boolean)).toEqual(["Hel", "lo"]);
    expect(await result.usage).toMatchObject({ inputTokens: 6, outputTokens: 4 });
    expect(hits[0]?.body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  test("one provider serves many people, and the model wins over the provider's connection", async () => {
    const shared = createAiuth({
      baseURL: `${baseURL}/`,
      clientSecret: "sec_test",
      connectionId: "con_default",
      headers: { "X-Trace": "1" },
    });
    const models = [
      shared("m"),
      shared("m", { connectionId: "con_ana" }),
      shared.languageModel("m", { connectionId: "con_bia" }),
    ];
    for (const model of models) await generateText({ model, prompt: "hi" });
    expect(hits.map((hit) => hit.headers.get("x-connection-id"))).toEqual(["con_default", "con_ana", "con_bia"]);
    expect(hits.every((hit) => hit.path === "/v1/chat/completions" && hit.headers.get("x-trace") === "1")).toBe(true);
  });

  test("settings that no account follows are left out, with a warning", async () => {
    const { warnings } = await generateText({
      model: provider("m", { connectionId: "con_ana" }),
      prompt: "hi",
      temperature: 0,
      maxOutputTokens: 100,
      stopSequences: ["x"],
      reasoning: "low",
    });
    expect(warnings?.map((warning) => "feature" in warning && warning.feature).sort()).toEqual([
      "maxOutputTokens",
      "stopSequences",
      "temperature",
    ]);
    expect(Object.keys(hits[0]?.body).sort()).toEqual(["messages", "model", "reasoning_effort"]);
  });

  test("structured output sends the JSON Schema", async () => {
    reply = () => completion('{"city":"Lima"}');
    const { output } = await generateText({
      model: provider("m", { connectionId: "con_ana" }),
      prompt: "hi",
      output: Output.object({
        schema: jsonSchema<{ city: string }>({ type: "object", properties: { city: { type: "string" } } }),
      }),
    });
    expect(output).toEqual({ city: "Lima" });
    expect(hits[0]?.body.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { schema: { properties: { city: { type: "string" } } } },
    });
  });
});

describe("errors", () => {
  test("an API error keeps its status, message and code", async () => {
    reply = () => refusal(401, "invalid_token", "Invalid token or revoked access.");
    const error = await failure(() =>
      generateText({ model: provider("m", { connectionId: "con_gone" }), prompt: "hi" }),
    );
    expect(APICallError.isInstance(error)).toBe(true);
    expect(error).toMatchObject({
      statusCode: 401,
      message: "Invalid token or revoked access.",
      isRetryable: false,
      data: { error: { code: "invalid_token" } },
    });
  });

  test("an error in the middle of a stream reaches the app", async () => {
    reply = () =>
      sse(chunk({ content: "Hel" }), {
        error: { message: "The response was interrupted.", type: "server_error", param: null, code: "stream_interrupted" },
      });
    const errors: unknown[] = [];
    const result = streamText({
      model: provider("m", { connectionId: "con_ana" }),
      prompt: "hi",
      onError: ({ error }) => void errors.push(error),
    });
    let text = "";
    for await (const delta of result.textStream) text += delta;
    expect(text).toBe("Hel");
    expect(String(errors[0])).toContain("The response was interrupted.");
  });

  test("a missing connection ID fails before any request", async () => {
    for (const run of [() => provider("m"), () => provider("m", { connectionId: "" }), () => aiuth.languageModel("m")]) {
      const error = await failure(run);
      expect(LoadSettingError.isInstance(error)).toBe(true);
      expect(error.message).toContain("aiuth connection ID is missing");
    }
    expect(hits).toHaveLength(0);
  });

  test("the secret comes from AIUTH_CLIENT_SECRET, read on each request", async () => {
    const before = process.env.AIUTH_CLIENT_SECRET;
    const model = createAiuth({ baseURL })("m", { connectionId: "con_ana" });
    try {
      delete process.env.AIUTH_CLIENT_SECRET;
      const error = await failure(() => generateText({ model, prompt: "hi" }));
      expect(LoadAPIKeyError.isInstance(error)).toBe(true);
      expect(error.message).toContain("AIUTH_CLIENT_SECRET");
      expect(hits).toHaveLength(0);
      process.env.AIUTH_CLIENT_SECRET = "sec_env";
      await generateText({ model, prompt: "hi" });
      expect(hits[0]?.headers.get("authorization")).toBe("Bearer sec_env");
    } finally {
      if (before === undefined) delete process.env.AIUTH_CLIENT_SECRET;
      else process.env.AIUTH_CLIENT_SECRET = before;
    }
  });

  test("there are no embedding or image models", () => {
    expect(() => provider.embeddingModel("m")).toThrow(NoSuchModelError);
    expect(() => provider.imageModel("m")).toThrow(NoSuchModelError);
  });
});
