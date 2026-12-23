// A separate app that uses "Sign in with Claude / Codex" — just like Sign in with Google.
import { type Connection, createAgentLogin } from "@oauth/client";
import OpenAI from "openai";

import page from "./page.html" with { type: "text" };

function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Run "bun run seed:example" first.`);
  return value;
}

const login = createAgentLogin({
  kitUrl: env("KIT_URL"),
  kitWebUrl: env("KIT_WEB_URL"),
  clientId: env("KIT_CLIENT_ID"),
  clientSecret: env("KIT_CLIENT_SECRET"),
  redirectUri: env("KIT_REDIRECT_URI"),
});

// Behind a proxy, the request itself doesn't show the public address.
const publicOrigin = new URL(env("KIT_REDIRECT_URI")).origin;
const secure = publicOrigin.startsWith("https:") ? "; Secure" : "";

// In memory, because it's an example. A real app stores `connection` with the user record.
type Session = { pending?: { state: string; verifier: string }; connection?: Connection };
const sessions = new Map<string, Session>();
const COOKIE = "notes_session";

function sessionOf(request: Request) {
  const id = request.headers.get("cookie")?.match(new RegExp(`${COOKIE}=([\\w-]+)`))?.[1];
  const known = id && sessions.get(id);
  if (known) return { session: known, headers: new Headers() };
  const fresh = crypto.randomUUID();
  const session: Session = {};
  sessions.set(fresh, session);
  return {
    session,
    headers: new Headers({ "set-cookie": `${COOKIE}=${fresh}; HttpOnly; SameSite=Lax; Path=/${secure}` }),
  };
}

function problem(error: unknown) {
  if (error instanceof OpenAI.APIError)
    return Response.json({ message: error.message }, { status: error.status ?? 502 });
  console.error(error);
  return Response.json({ message: "The app couldn't reach aiuth." }, { status: 502 });
}

const server = Bun.serve({
  port: 3002,
  idleTimeout: 255,
  async fetch(request) {
    const url = new URL(request.url);
    const { session, headers } = sessionOf(request);
    const go = (to: string) => {
      headers.set("location", to);
      return new Response(null, { status: 302, headers });
    };
    if (request.method === "POST" && request.headers.get("origin") !== publicOrigin)
      return new Response(null, { status: 403 });

    const ai = (connection: Connection) =>
      new OpenAI({ ...login.ai(connection.connectionId), maxRetries: 0 });
    const signedOut = () =>
      Response.json({ message: "Sign in with Claude or Codex first." }, { status: 401 });

    switch (`${request.method} ${url.pathname}`) {
      case "GET /":
        headers.set("content-type", "text/html; charset=utf-8");
        return new Response(page as unknown as string, { headers });

      case "GET /me":
        return Response.json(
          {
            user: session.connection?.user ?? null,
            provider: session.connection?.provider ?? null,
            providers: session.connection?.providers ?? [],
            connectionId: session.connection?.connectionId ?? null,
          },
          { headers },
        );

      case "GET /login": {
        const provider = url.searchParams.get("provider") as Connection["provider"] | null;
        // No user_id needed: aiuth identifies the person straight from Claude/Codex!
        // If already signed in and adding the second provider, pass connectionId to attach to the same container.
        const { url: to, ...pending } = await login.start({
          ...(provider ? { provider } : {}),
          ...(session.connection ? { connectionId: session.connection.connectionId } : {}),
        });
        session.pending = pending;
        return go(to);
      }

      case "GET /callback": {
        const pending = session.pending;
        session.pending = undefined;
        if (!pending) return go("/?error=1");
        try {
          const connection = await login.finish(url, pending);
          if (!connection) return go("/?declined=1");
          session.connection = connection;
          return go("/");
        } catch (error) {
          console.error(error);
          return go("/?error=1");
        }
      }

      case "POST /logout":
        if (session.connection)
          await login.revoke(session.connection.accessToken).catch(console.error);
        session.connection = undefined;
        return Response.json({ ok: true });

      case "GET /models":
        if (!session.connection) return signedOut();
        try {
          return Response.json(
            (await ai(session.connection).models.list()).data.map((model) => ({
              id: model.id,
              owned_by: model.owned_by,
            })),
          );
        } catch (error) {
          return problem(error);
        }

      case "POST /ask": {
        if (!session.connection) return signedOut();
        const { text, model } = (await request.json()) as { text: string; model: string };
        try {
          const stream = await ai(session.connection).chat.completions.create({
            model,
            stream: true,
            messages: [
              {
                role: "system",
                content: "You help improve short notes. Answer in the note's language.",
              },
              { role: "user", content: text },
            ],
          });
          const encoder = new TextEncoder();
          return new Response(
            new ReadableStream({
              async start(controller) {
                try {
                  for await (const chunk of stream)
                    controller.enqueue(encoder.encode(chunk.choices[0]?.delta.content ?? ""));
                } catch (error) {
                  controller.enqueue(
                    encoder.encode(
                      `\n\n[The answer stopped: ${error instanceof Error ? error.message : "error"}]`,
                    ),
                  );
                }
                controller.close();
              },
              cancel: () => stream.controller.abort(),
            }),
            { headers: { "content-type": "text/plain; charset=utf-8" } },
          );
        } catch (error) {
          return problem(error);
        }
      }
    }
    return new Response("Not found", { status: 404 });
  },
});
console.log(`Example app on http://localhost:${server.port}`);
