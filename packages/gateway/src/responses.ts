import type { ChatEvent, ChatRequest } from "./chat";
import { GatewayError } from "./errors";

/** Fields the ChatGPT plan route accepts after translation. Anything else gets a clear 400. */
const SUPPORTED = new Set([
  "model",
  "messages",
  "stream",
  "stream_options",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "reasoning_effort",
  "response_format",
]);
const NAMESPACE = "app";

const unsupported = (param: string, message?: string) =>
  new GatewayError(
    400,
    "unsupported_parameter",
    message ?? `The ChatGPT plan doesn't accept the "${param}" parameter.`,
    param,
  );

const plain = (content: string | { text: string }[] | null | undefined) =>
  typeof content === "string" ? content : (content ?? []).map((part) => part.text).join("");

/** Chat Completions request -> Responses request for ChatGPT plan usage. */
export function toResponsesRequest(request: ChatRequest) {
  for (const [key, value] of Object.entries(request))
    if (!SUPPORTED.has(key) && value !== undefined && value !== null) throw unsupported(key);

  const instructions: string[] = [];
  const input: Record<string, unknown>[] = [];
  for (const message of request.messages) {
    if (message.role === "system" || message.role === "developer") {
      // Leading ones become instructions; later ones keep their place in the conversation.
      if (input.length === 0) instructions.push(plain(message.content));
      else input.push({ role: "developer", content: plain(message.content) });
    } else if (message.role === "user") {
      const content =
        typeof message.content === "string"
          ? message.content
          : message.content.map((part) => {
              if (part.type === "text") return { type: "input_text", text: part.text };
              if (part.type === "image_url")
                return {
                  type: "input_image",
                  image_url: part.image_url.url,
                  detail: part.image_url.detail ?? "auto",
                };
              return { type: "input_file", ...part.file };
            });
      input.push({ role: "user", content });
    } else if (message.role === "assistant") {
      const said = plain(message.content);
      if (said) input.push({ role: "assistant", content: said });
      for (const call of message.tool_calls ?? [])
        input.push({
          type: "function_call",
          call_id: call.id,
          namespace: NAMESPACE,
          name: call.function.name,
          arguments: call.function.arguments,
        });
    } else if (message.role === "tool")
      input.push({
        type: "function_call_output",
        call_id: message.tool_call_id,
        output: plain(message.content),
      });
  }

  const choice = request.tool_choice;
  if (choice != null && !["auto", "none", "required"].includes(choice as string))
    throw unsupported("tool_choice", 'Use "auto", "none" ou "required" em tool_choice.');

  const format = request.response_format;
  return {
    model: request.model,
    input,
    store: false,
    stream: true,
    ...(instructions.length ? { instructions: instructions.join("\n\n") } : {}),
    ...(request.tools?.length
      ? {
          tools: [
            {
              type: "namespace",
              name: NAMESPACE,
              description: "Ferramentas do aplicativo.",
              tools: request.tools.map(({ function: fn }) => ({
                type: "function",
                name: fn.name,
                description: fn.description,
                parameters: fn.parameters ?? { type: "object", properties: {} },
                strict: fn.strict ?? false,
              })),
            },
          ],
        }
      : {}),
    ...(choice != null ? { tool_choice: choice } : {}),
    ...(request.parallel_tool_calls !== undefined
      ? { parallel_tool_calls: request.parallel_tool_calls }
      : {}),
    ...(request.reasoning_effort ? { reasoning: { effort: request.reasoning_effort } } : {}),
    ...(format && format.type !== "text"
      ? {
          text: {
            format:
              format.type === "json_schema"
                ? { type: "json_schema", ...format.json_schema }
                : { type: "json_object" },
          },
        }
      : {}),
  };
}

/** Yields the JSON payload of every `data:` event in a server-sent event stream. */
export async function* readSse(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = (block: string) => {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    return data && data !== "[DONE]" ? JSON.parse(data) : undefined;
  };
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const event = parse(block);
      if (event) yield event;
    }
  }
  const last = parse(buffer);
  if (last) yield last;
}

const STATUS: Record<string, number> = {
  subscription_sharing_user_not_eligible: 403,
  subscription_sharing_usage_limit_exceeded: 429,
  subscription_sharing_usage_unavailable: 503,
  subscription_sharing_unsupported_capability: 400,
  subscription_sharing_user_unavailable: 503,
  rate_limit_exceeded: 429,
};
const HELP: Record<string, string> = {
  subscription_sharing_usage_limit_exceeded:
    "O limite de uso do plano para este app foi atingido. Veja https://chatgpt.com/settings/usage",
  subscription_sharing_user_not_eligible:
    "This ChatGPT account can't use its plan in other apps.",
};

export function responsesError(
  error: { code?: string | null; message?: string; param?: string | null } | null | undefined,
  status?: number,
) {
  const code = error?.code ?? "provider_error";
  return new GatewayError(
    status ?? STATUS[code] ?? 502,
    code,
    HELP[code] ?? error?.message ?? "The provider didn't finish the response.",
    error?.param ?? null,
  );
}

/** Responses stream -> normalized events. Only `response.completed` counts as success. */
export async function* fromResponsesStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ChatEvent> {
  let usedTools = false;
  for await (const event of readSse(body)) {
    const usage = event.response?.usage && {
      input: event.response.usage.input_tokens ?? 0,
      output: event.response.usage.output_tokens ?? 0,
    };
    switch (event.type) {
      case "response.output_text.delta":
      case "response.refusal.delta":
        yield { type: "text", delta: event.delta };
        break;
      case "response.output_item.added":
        if (event.item?.type === "function_call") {
          usedTools = true;
          yield {
            type: "tool",
            index: event.output_index,
            id: event.item.call_id,
            name: event.item.name,
          };
        }
        break;
      case "response.function_call_arguments.delta":
        yield { type: "tool_args", index: event.output_index, delta: event.delta };
        break;
      case "response.completed":
        yield { type: "done", finish: usedTools ? "tool_calls" : "stop", usage };
        return;
      case "response.incomplete":
        yield {
          type: "done",
          finish:
            event.response?.incomplete_details?.reason === "content_filter"
              ? "content_filter"
              : "length",
          usage,
        };
        return;
      case "response.failed":
        throw responsesError(event.response?.error);
      case "error":
        throw responsesError(event.error ?? event);
    }
  }
  throw new GatewayError(502, "stream_interrupted", "O provedor encerrou a resposta no meio.");
}
