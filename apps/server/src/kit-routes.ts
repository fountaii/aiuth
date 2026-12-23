import { GatewayError } from "@oauth/gateway";
import { PROVIDER_IDS } from "@oauth/gateway/catalog";
import { Elysia } from "elysia";
import z from "zod";

import { kit } from "./services";

const fail = (error: unknown) => {
  if (error instanceof GatewayError) return Response.json(error.toJSON(), { status: error.status });
  if (error instanceof Error && error.name === "AbortError") return new Response(null, { status: 499 });
  console.error(error);
  return Response.json(
    new GatewayError(500, "internal_error", "Something failed on the server.").toJSON(),
    { status: 500 },
  );
};

/** The /oauth routes answer errors like RFC 6749, which is what OAuth libraries read. */
const oauthFail = (error: unknown) => {
  const response = fail(error);
  if (!(error instanceof GatewayError)) return response;
  const code =
    error.code === "invalid_client" || error.code === "invalid_grant" || error.code === "invalid_token"
      ? error.code
      : error.status < 500
        ? "invalid_request"
        : "server_error";
  return Response.json(
    { error: code, error_description: error.message, ...(code === error.code ? {} : { code: error.code }) },
    {
      status: error.status,
      headers: {
        "cache-control": "no-store",
        ...(code === "invalid_client" ? { "www-authenticate": "Basic" } : {}),
        ...(code === "invalid_token" ? { "www-authenticate": 'Bearer error="invalid_token"' } : {}),
      },
    },
  );
};

const handle = (run: (request: Request) => Promise<Response>, onError = fail) => async (context: { request: Request }) => {
  try {
    return await run(context.request);
  } catch (error) {
    return onError(error);
  }
};

async function fields(request: Request): Promise<any> {
  try {
    if (request.headers.get("content-type")?.includes("application/json")) return await request.json();
    return Object.fromEntries(await request.formData());
  } catch {
    throw new GatewayError(400, "invalid_request", "The request body couldn't be read.");
  }
}

/** Apps may send their credentials in the body or, as many OAuth libraries do, with HTTP Basic. */
async function clientFields(request: Request) {
  const body = await fields(request);
  const basic = request.headers.get("authorization")?.match(/^Basic (.+)$/i)?.[1];
  if (!basic) return body;
  try {
    const text = Buffer.from(basic, "base64").toString("utf8");
    const split = text.indexOf(":");
    if (split < 0) throw new Error("No colon");
    return {
      ...body,
      client_id: decodeURIComponent(text.slice(0, split)),
      client_secret: decodeURIComponent(text.slice(split + 1)),
    };
  } catch {
    throw new GatewayError(401, "invalid_client", "The Authorization header couldn't be read.");
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const path = issue?.path.join(".") ?? "";
  throw new GatewayError(400, "invalid_request", `${path}: ${issue?.message}`, path || null);
}

const client = { client_id: z.string(), client_secret: z.string() };
const tokenBody = z.object({
  ...client,
  grant_type: z.literal("authorization_code"),
  code: z.string(),
  redirect_uri: z.string().optional(),
  code_verifier: z.string().min(43).max(128).optional(),
});
const linkBody = z.object({ ...client, connection_id: z.string() });
const revokeBody = z
  .object({
    ...client,
    token: z.string().optional(),
    connection_id: z.string().optional(),
    provider: z.enum(PROVIDER_IDS).optional(),
  })
  .refine((body) => Boolean(body.token || body.connection_id), {
    message: "Provide token or connection_id.",
  });
const connectStartBody = z.object({
  clientId: z.string().min(1).max(200),
  redirectUri: z.string().max(2000).optional(),
  state: z.string().max(2000).optional(),
  codeChallenge: z.string().max(200).optional(),
  codeChallengeMethod: z.string().max(20).optional(),
  linkToken: z.string().min(1).max(1000).optional(),
  connectionId: z.string().min(1).max(200).optional(),
  provider: z.enum(PROVIDER_IDS),
  returnTo: z.string().min(1).max(4000),
});
const connectCodeBody = z.object({
  code: z.string().min(1).max(4000),
});

const checkWebOrigin = (request: Request) => {
  if (request.headers.get("origin") !== new URL(kit.config.webUrl).origin)
    throw new GatewayError(403, "invalid_origin", "Origin not allowed.");
};

const FLOW_COOKIE = "aiuth_flow";
const readFlowCookie = (request: Request) =>
  request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${FLOW_COOKIE}=([\\w-]+)`))?.[1];
const makeFlowCookie = (value: string, maxAge: number) => {
  const secure = kit.config.publicUrl.startsWith("https://");
  return `${FLOW_COOKIE}=${value}; HttpOnly; Path=/; Max-Age=${maxAge}; ${
    secure ? "SameSite=None; Secure" : "SameSite=Lax"
  }`;
};

const credentials = ({ headers }: Request) => ({
  authorization: headers.get("authorization"),
  connection: headers.get("x-connection-id"),
  provider: headers.get("x-provider"),
});

const redirect = (url: string, extraHeaders?: Record<string, string>) =>
  new Response(null, {
    status: 302,
    headers: {
      location: url,
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });

const raw = { parse: "none" } as const;

const { publicUrl, webUrl } = kit.config;

export const kitRoutes = new Elysia()
  // What OAuth libraries need to know, so that people don't have to type each address.
  .get("/.well-known/oauth-authorization-server", () =>
    Response.json({
      issuer: publicUrl,
      authorization_endpoint: `${publicUrl}/oauth/authorize`,
      token_endpoint: `${publicUrl}/oauth/token`,
      userinfo_endpoint: `${publicUrl}/oauth/userinfo`,
      revocation_endpoint: `${publicUrl}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
      revocation_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
    }),
  )
  .get("/oauth/authorize", ({ request }) => redirect(`${webUrl}/connect${new URL(request.url).search}`))
  .post(
    "/oauth/token",
    handle(async (request) => {
      const body = parse(tokenBody, await clientFields(request));
      const token = await kit.exchangeCode({
        clientId: body.client_id,
        clientSecret: body.client_secret,
        code: body.code,
        codeVerifier: body.code_verifier,
        redirectUri: body.redirect_uri,
      });
      return Response.json(token, { headers: { "cache-control": "no-store" } });
    }, oauthFail),
    raw,
  )
  // Lets the app's server add another provider to a person who already signed in.
  .post(
    "/oauth/link",
    handle(async (request) => {
      const body = parse(linkBody, await clientFields(request));
      return Response.json(
        await kit.createLinkToken(body.client_id, body.client_secret, body.connection_id),
        { headers: { "cache-control": "no-store" } },
      );
    }, oauthFail),
    raw,
  )
  .get(
    "/oauth/userinfo",
    handle(async (request) =>
      Response.json(await kit.getUserInfo(credentials(request)), {
        headers: { "cache-control": "no-store" },
      }),
    oauthFail),
  )
  .post(
    "/oauth/revoke",
    handle(async (request) => {
      const body = parse(revokeBody, await clientFields(request));
      await kit.revokeToken(body.client_id, body.client_secret, {
        token: body.token,
        connectionId: body.connection_id,
        provider: body.provider,
      });
      return new Response(null, { status: 200 });
    }, oauthFail),
    raw,
  )
  .get(
    "/v1/models",
    handle(async (request) => Response.json(await kit.listModels(credentials(request)))),
  )
  .post(
    "/v1/chat/completions",
    handle(async (request) =>
      kit.chat(credentials(request), await fields(request), request.signal),
    ),
    raw,
  )
  // Public sign-in of an app's own users.
  .post(
    "/connect/start",
    handle(async (request) => {
      checkWebOrigin(request);
      const body = parse(connectStartBody, await fields(request));
      const { flowToken, ...step } = await kit.startConnect(
        {
          clientId: body.clientId,
          redirectUri: body.redirectUri,
          state: body.state,
          codeChallenge: body.codeChallenge,
          codeChallengeMethod: body.codeChallengeMethod,
          linkToken: body.linkToken,
          connectionId: body.connectionId,
        },
        body.provider,
        body.returnTo,
      );
      return Response.json(step, {
        headers: {
          "set-cookie": makeFlowCookie(flowToken, 900),
          "cache-control": "no-store",
        },
      });
    }),
    raw,
  )
  .get(
    "/connect/status",
    handle(async (request) =>
      Response.json(await kit.cliLoginStatus(readFlowCookie(request)), {
        headers: { "cache-control": "no-store" },
      }),
    ),
  )
  .post(
    "/connect/code",
    handle(async (request) => {
      checkWebOrigin(request);
      const body = parse(connectCodeBody, await fields(request));
      return Response.json(await kit.submitCliLoginCode(readFlowCookie(request), body.code), {
        headers: { "cache-control": "no-store" },
      });
    }),
    raw,
  )
  .post(
    "/connect/cancel",
    handle(async (request) => {
      checkWebOrigin(request);
      kit.cancelCliLogin(readFlowCookie(request));
      return Response.json(
        { ok: true },
        {
          headers: {
            "set-cookie": makeFlowCookie("", 0),
            "cache-control": "no-store",
          },
        },
      );
    }),
  )
  .get("/cli/callback", async ({ request }) =>
    redirect(
      await kit.finishCliLoginByFlow(readFlowCookie(request), new URL(request.url).searchParams),
    ),
  )
  .get("/providers/:provider/callback", async ({ request, params }) => {
    const { url, clearCookie } = await kit.finishConnect(
      readFlowCookie(request),
      params.provider,
      new URL(request.url).searchParams,
    );
    return redirect(url, clearCookie ? { "set-cookie": makeFlowCookie("", 0) } : undefined);
  });
