import { createHash, randomUUID } from "node:crypto";

export type Person = {
  connectionId: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
  provider: string;
};

export const CLIENT_ID = "app_test";
export const CLIENT_SECRET = "sec_test";

/** Answers like the /oauth and /v1 routes of a real aiuth server, with the same checks. */
export function startFakeAiuth() {
  const codes = new Map<string, { person: Person; challenge: string | null; redirectUri: string | null }>();
  const tokens = new Map<string, Person>();
  const profile = (person: Person) => ({
    id: person.connectionId,
    provider_user_id: `subject-of-${person.connectionId}`,
    email: person.email,
    email_verified: person.emailVerified,
    name: person.name,
    username: null,
    plan: "pro",
    provider: person.provider,
  });
  const fail = (status: number, error: string) => Response.json({ error }, { status });

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const bearer = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
      if (pathname === "/oauth/token" && request.method === "POST") {
        const body = await request.formData();
        if (body.get("client_id") !== CLIENT_ID || body.get("client_secret") !== CLIENT_SECRET)
          return fail(401, "invalid_client");
        const key = String(body.get("code"));
        const code = codes.get(key);
        codes.delete(key);
        const verifier = createHash("sha256").update(String(body.get("code_verifier"))).digest("base64url");
        if (!code || code.challenge !== verifier || code.redirectUri !== body.get("redirect_uri"))
          return fail(400, "invalid_grant");
        const token = `oat_${randomUUID()}`;
        tokens.set(token, code.person);
        return Response.json({
          access_token: token,
          token_type: "Bearer",
          expires_in: 90 * 86_400,
          provider: code.person.provider,
          providers: [code.person.provider],
          connection_id: code.person.connectionId,
          user: profile(code.person),
        });
      }
      if (pathname === "/oauth/userinfo") {
        const person = tokens.get(bearer);
        if (!person) return fail(401, "invalid_token");
        return Response.json({
          sub: person.connectionId,
          ...profile(person),
          providers: [person.provider],
        });
      }
      if (pathname === "/v1/models") {
        const connection = request.headers.get("x-connection-id");
        if (bearer !== CLIENT_SECRET || ![...tokens.values()].some((p) => p.connectionId === connection))
          return fail(401, "invalid_token");
        return Response.json({ object: "list", data: [{ id: "a-model" }] });
      }
      return fail(404, "not_found");
    },
  });

  return {
    url: `http://localhost:${server.port}`,
    /** The person approves on aiuth's page. Returns the address that their browser goes back to. */
    approve(authorizeUrl: string, person: Person) {
      const query = new URL(authorizeUrl).searchParams;
      const code = randomUUID();
      codes.set(code, {
        person,
        challenge: query.get("code_challenge"),
        redirectUri: query.get("redirect_uri"),
      });
      const back = new URL(query.get("redirect_uri") as string);
      back.searchParams.set("code", code);
      back.searchParams.set("state", query.get("state") as string);
      return back;
    },
    stop: () => server.stop(true),
  };
}
