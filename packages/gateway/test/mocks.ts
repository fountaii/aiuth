import { exportJWK, generateKeyPair, SignJWT } from "jose";

import { sha256 } from "../src/vault";

type Hit = { path: string; body: any; headers: Headers };

/** Behaves like the documented OpenAI endpoints: rotating refresh tokens, PKCE, Responses SSE. */
export async function mockOpenAI(port = 0) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const hits: Hit[] = [];
  const pending = new Map<string, { challenge: string; nonce: string; clientId: string; redirect: string }>();
  let current = { access: "", refresh: "" };
  let serial = 0;
  const state = {
    expiresIn: 3600,
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    subject: "user-1",
    /** Queue of custom answers for /v1/responses. */
    replies: [] as ((body: any) => Response)[],
    refreshes: 0,
    revoked: [] as string[],
    failRefresh: undefined as undefined | (() => Response),
  };
  const issue = async (clientId: string, nonce?: string): Promise<Response> => {
    serial++;
    current = { access: `access-${serial}`, refresh: `refresh-${serial}` };
    const idToken = await new SignJWT({ email: "ana@example.com", ...(nonce ? { nonce } : {}) })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(base())
      .setAudience(clientId)
      .setSubject(state.subject)
      .setExpirationTime("1h")
      .sign(privateKey);
    return Response.json({
      access_token: current.access,
      refresh_token: current.refresh,
      id_token: idToken,
      token_type: "Bearer",
      expires_in: state.expiresIn,
      scope: state.scope,
    });
  };
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    port,
    hostname: "0.0.0.0",
    idleTimeout: 60,
    async fetch(request): Promise<Response> {
      const url = new URL(request.url);
      const text = await request.text();
      const json = request.headers.get("content-type")?.includes("json");
      const body = !text ? {} : json ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
      hits.push({ path: url.pathname, body, headers: request.headers });
      if (url.pathname === "/.well-known/openid-configuration")
        return Response.json({ jwks_uri: `${base()}/jwks`, revocation_endpoint: `${base()}/revoke` });
      if (url.pathname === "/jwks") return Response.json({ keys: [jwk] });
      if (url.pathname === "/revoke") {
        state.revoked.push(body.token);
        return new Response(null);
      }
      if (url.pathname === "/api/accounts/oauth/token") {
        if (body.grant_type === "refresh_token") {
          state.refreshes++;
          if (state.failRefresh) return state.failRefresh();
          await Bun.sleep(60);
          if (body.refresh_token !== current.refresh)
            return Response.json({ error: "refresh_token_reused" }, { status: 400 });
          return issue(body.client_id);
        }
        const wanted = pending.get(body.code);
        pending.delete(body.code);
        if (
          !wanted ||
          wanted.challenge !== sha256(body.code_verifier) ||
          wanted.clientId !== body.client_id ||
          wanted.redirect !== body.redirect_uri
        )
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        return issue(body.client_id, wanted.nonce);
      }
      if (request.headers.get("authorization") !== `Bearer ${current.access}`)
        return Response.json({ detail: "bad token" }, { status: 401 });
      if (url.pathname === "/v1/models")
        return Response.json({
          models: [
            { slug: "gpt-test", display_name: "GPT Test", visibility: "list" },
            { slug: "hidden", visibility: "hide" },
          ],
        });
      if (url.pathname === "/v1/responses") {
        // Codex tries a WebSocket first and falls back to POST.
        if (request.method !== "POST") return new Response(null, { status: 426 });
        const reply = state.replies.shift();
        return reply ? reply(body) : textReply("Hello, world");
      }
      return new Response("not found", { status: 404 });
    },
  });
  const base = (): string => `http://127.0.0.1:${server.port}`;
  return {
    state,
    hits,
    base: base(),
    port: server.port as number,
    /** What the person does in the browser. Returns the callback's query string. */
    approve(authorizeUrl: string, clientId = "oaiapp_1") {
      const query = new URL(authorizeUrl).searchParams;
      const code = `code-${++serial}`;
      const issued = query.get("client_id") === "dynamic_agent_client" ? clientId : (query.get("client_id") as string);
      pending.set(code, {
        challenge: query.get("code_challenge") as string,
        nonce: query.get("nonce") as string,
        redirect: query.get("redirect_uri") as string,
        clientId: issued,
      });
      return new URLSearchParams({ code, state: query.get("state") as string, client_id: issued });
    },
    invalidateAccess: () => void (current.access = "gone"),
    stop: () => server.stop(true),
  };
}

export const events = (...list: object[]) =>
  new Response(list.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });

export const textReply = (text: string) => {
  const id = `msg_${Math.random().toString(36).slice(2)}`;
  const item = { type: "message", id, role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  return events(
    { type: "response.created", response: { id: "resp_1" } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    ...text.split(/(?<= )/).map((delta) => ({ type: "response.output_text.delta", item_id: id, output_index: 0, content_index: 0, delta })),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_1", output: [item], usage: { input_tokens: 7, input_tokens_details: { cached_tokens: 0 }, output_tokens: 3, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 10 } } },
  );
};

export const anthropicTextReply = (text: string, model = "claude-sonnet-5-6") => {
  const frame = (event: string, data: object) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const parts = text.split(/(?<= )/);
  return new Response(
    [
      frame("message_start", {
        type: "message_start",
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          content: [],
          model,
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 12, output_tokens: 1 },
        },
      }),
      frame("content_block_start", {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      }),
      ...parts.map((delta) =>
        frame("content_block_delta", {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: delta },
        }),
      ),
      frame("content_block_stop", { type: "content_block_stop", index: 0 }),
      frame("message_delta", {
        type: "message_delta",
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 5 },
      }),
      frame("message_stop", { type: "message_stop" }),
    ].join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
};

/** Behaves like the Anthropic Messages SSE endpoint for testing the real Claude CLI. */
export function mockAnthropic(port = 0) {
  const hits: Hit[] = [];
  const state = {
    replies: [] as ((body: any) => Response)[],
    fail: undefined as undefined | (() => Response),
  };
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    port,
    hostname: "0.0.0.0",
    idleTimeout: 60,
    async fetch(request): Promise<Response> {
      const url = new URL(request.url);
      const text = await request.text();
      const body = text ? JSON.parse(text) : {};
      hits.push({ path: url.pathname, body, headers: request.headers });
      if (url.pathname === "/v1/messages") {
        if (state.fail) return state.fail();
        const reply = state.replies.shift();
        return reply ? reply(body) : anthropicTextReply("Hello from Claude.", body.model);
      }
      return new Response("not found", { status: 404 });
    },
  });
  return {
    state,
    hits,
    port: server.port as number,
    base: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  };
}
