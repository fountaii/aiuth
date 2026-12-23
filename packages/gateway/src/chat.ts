import z from "zod";

import { GatewayError } from "./errors";
import { randomToken } from "./vault";

const textPart = z.object({ type: z.literal("text"), text: z.string() });
const userPart = z.discriminatedUnion("type", [
  textPart,
  z.object({
    type: z.literal("image_url"),
    image_url: z.object({ url: z.string(), detail: z.string().optional() }),
  }),
  z.object({
    type: z.literal("file"),
    file: z.object({ filename: z.string().optional(), file_data: z.string() }),
  }),
]);
const text = z.union([z.string(), z.array(textPart)]);

const toolCall = z.object({
  id: z.string(),
  type: z.literal("function"),
  function: z.object({ name: z.string(), arguments: z.string() }),
});

export const chatRequest = z.looseObject({
  model: z.string().min(1),
  messages: z
    .array(
      z.discriminatedUnion("role", [
        z.object({ role: z.enum(["system", "developer"]), content: text }),
        z.object({ role: z.literal("user"), content: z.union([z.string(), z.array(userPart)]) }),
        z.object({
          role: z.literal("assistant"),
          content: text.nullish(),
          tool_calls: z.array(toolCall).optional(),
        }),
        z.object({ role: z.literal("tool"), tool_call_id: z.string(), content: text }),
      ]),
    )
    .min(1),
  stream: z.boolean().nullish(),
  stream_options: z.object({ include_usage: z.boolean().optional() }).nullish(),
  tools: z
    .array(
      z.object({
        type: z.literal("function"),
        function: z.object({
          name: z.string(),
          description: z.string().optional(),
          parameters: z.record(z.string(), z.unknown()).optional(),
          strict: z.boolean().nullish(),
        }),
      }),
    )
    .optional(),
  tool_choice: z.unknown().optional(),
  parallel_tool_calls: z.boolean().optional(),
  reasoning_effort: z.string().optional(),
  response_format: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("text") }),
      z.object({ type: z.literal("json_object") }),
      z.object({
        type: z.literal("json_schema"),
        json_schema: z.object({
          name: z.string(),
          description: z.string().optional(),
          schema: z.record(z.string(), z.unknown()).optional(),
          strict: z.boolean().nullish(),
        }),
      }),
    ])
    .optional(),
});
export type ChatRequest = z.infer<typeof chatRequest>;

export function parseChatRequest(body: unknown): ChatRequest {
  const parsed = chatRequest.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const path = issue?.path.join(".") || null;
  throw new GatewayError(400, "invalid_request", `${path ?? "body"}: ${issue?.message}`, path);
}

export type Usage = { input: number; output: number };

/** What every provider adapter produces, whatever its wire format is. */
export type ChatEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; index: number; id: string; name: string }
  | { type: "tool_args"; index: number; delta: string }
  | { type: "done"; finish: "stop" | "length" | "tool_calls" | "content_filter"; usage?: Usage };

const usageBody = (usage?: Usage) => ({
  prompt_tokens: usage?.input ?? 0,
  completion_tokens: usage?.output ?? 0,
  total_tokens: (usage?.input ?? 0) + (usage?.output ?? 0),
});

const envelope = (model: string) => ({
  id: `chatcmpl-${randomToken(18)}`,
  created: Math.floor(Date.now() / 1000),
  model,
});

export async function toCompletion(events: AsyncIterable<ChatEvent>, model: string) {
  let content = "";
  let finish = "stop";
  let usage: Usage | undefined;
  const calls = new Map<number, z.infer<typeof toolCall>>();
  for await (const event of events) {
    if (event.type === "text") content += event.delta;
    else if (event.type === "tool")
      calls.set(event.index, {
        id: event.id,
        type: "function",
        function: { name: event.name, arguments: "" },
      });
    else if (event.type === "tool_args") {
      const call = calls.get(event.index);
      if (call) call.function.arguments += event.delta;
    } else ({ finish, usage } = { finish: event.finish, usage: event.usage });
  }
  return {
    ...envelope(model),
    object: "chat.completion" as const,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant" as const,
          content: content || (calls.size ? null : ""),
          ...(calls.size ? { tool_calls: [...calls.values()] } : {}),
        },
        finish_reason: finish,
      },
    ],
    usage: usageBody(usage),
  };
}

export async function* toChunks(
  events: AsyncIterable<ChatEvent>,
  model: string,
  includeUsage: boolean,
) {
  const base = { ...envelope(model), object: "chat.completion.chunk" as const };
  const chunk = (delta: object, finish: string | null = null) => ({
    ...base,
    choices: [{ index: 0, delta, finish_reason: finish }],
    ...(includeUsage ? { usage: null } : {}),
  });
  yield chunk({ role: "assistant", content: "" });
  // Chat Completions numbers tool calls from 0; other APIs number every output item.
  const slots = new Map<number, number>();
  for await (const event of events) {
    if (event.type === "text") yield chunk({ content: event.delta });
    else if (event.type === "tool") {
      slots.set(event.index, slots.size);
      yield chunk({
        tool_calls: [
          {
            index: slots.get(event.index),
            id: event.id,
            type: "function",
            function: { name: event.name, arguments: "" },
          },
        ],
      });
    } else if (event.type === "tool_args")
      yield chunk({
        tool_calls: [{ index: slots.get(event.index), function: { arguments: event.delta } }],
      });
    else {
      yield chunk({}, event.finish);
      if (includeUsage) yield { ...base, choices: [], usage: usageBody(event.usage) };
    }
  }
}
