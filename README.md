# aiuth

[![CI](https://github.com/fountaii/aiuth/actions/workflows/ci.yml/badge.svg)](https://github.com/fountaii/aiuth/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-c6f27a)](LICENSE)

**Sign in with Claude or Codex**, the way you sign in with Google. Your app gets the person's profile and an OpenAI-compatible API that runs on their own AI account, in one Docker container per user and app.

<p>
  <img src="docs/images/sign-in.png" width="49%" alt="The sign-in page of an app called Notepad, with a Claude button and a Codex button">
  <img src="docs/images/codex.png" width="49%" alt="The Codex step, with a one-time code already copied and a button that opens OpenAI in a new window">
</p>

- **Standard OAuth 2.0** with PKCE, so any OAuth library works.
- **OpenAI-compatible API** with streaming and images. Point the OpenAI SDK at it.
- **Official tools only.** The sign-in runs in the real Claude Code and Codex, isolated in a container.
- **Console included** to create apps, see connections and charge for plans with Stripe.

[Run it](#run-it) · [Integrate it](#integrate-it) · [Deploy it](#deploy-it) · [Contribute](CONTRIBUTING.md)

> aiuth is an independent product. It is not affiliated with, endorsed by or sponsored by Anthropic or OpenAI. Claude, Codex and ChatGPT are trademarks of their respective owners.

## Before you launch

- **Provider terms.** Anthropic's [legal page for Claude Code](https://code.claude.com/docs/en/legal-and-compliance) doesn't allow third-party developers to offer Claude.ai login or to route requests through people's Free, Pro or Max credentials. A disclaimer doesn't change that. Get permission, or legal advice, before you offer this to the public.
- **Remote vs local sign-in.** When `BETTER_AUTH_URL` / `API_URL` is `localhost`, sign-in uses a 1-click loopback redirect. On remote deployments, aiuth automatically switches to Codex device-code authorization (`codex login --device-auth`) and Claude manual code paste (`claude auth login`), so the browser never hits an unreachable `localhost` callback. The provider opens in its own browser window and closes when the sign-in ends.
- **Legal pages.** Set the operator and contact email in `apps/web/src/lib/legal.ts` and have a lawyer review `/terms` and `/privacy`.

## Run it

You need [Bun](https://bun.sh) and Docker.

```bash
git clone https://github.com/fountaii/aiuth.git
cd aiuth
bun install
bun run setup           # writes the .env files, with new secrets
bun run db:start        # MongoDB on port 27018
bun run sandbox:build   # image with Claude Code and Codex
bun run seed:example    # registers the Notepad example
bun run dev
```

- `http://localhost:3001`: website and developer console
- `http://localhost:3000`: OAuth server and OpenAI-compatible API
- `http://localhost:3002`: Notepad, the example app

The settings are described in `apps/server/.env.schema`. The console's own sign-in uses aiuth too, so it needs `SANDBOX_DRIVER=docker`, which `setup` turns on. The server in `docker-compose.yml` has the sandbox off, so nobody can sign in there.

## Integrate it

1. Create an app in the console with its redirect address, then add the buttons:

   ```html
   <a href="http://localhost:3000/oauth/authorize?client_id=app_...&provider=claude&state=RANDOM">Sign in with Claude</a>
   <a href="http://localhost:3000/oauth/authorize?client_id=app_...&provider=codex&state=RANDOM">Sign in with Codex</a>
   ```

2. The person approves and returns to `redirect_uri?code=...&state=...`. Check `state`, then trade the code on your server within 5 minutes:

   ```bash
   curl http://localhost:3000/oauth/token \
     -u "$CLIENT_ID:$CLIENT_SECRET" \
     -d grant_type=authorization_code -d code=...
   ```

   The answer has `access_token`, `connection_id`, `providers` and `user` with `id`, `email`, `name`, `username` and `plan`. Save `connection_id` with your user.

3. Call the person's AI from your server, with your client secret:

   ```ts
   import OpenAI from "openai";

   const ai = new OpenAI({
     baseURL: "http://localhost:3000/v1",
     apiKey: process.env.AIUTH_CLIENT_SECRET,
     defaultHeaders: { "X-Connection-Id": connectionId },
   });
   ```

The secret never goes to the browser. `/v1` refuses the `access_token`, which only reads the profile. Create a new secret in the app's settings if it leaks.

| Address | What it does |
| --- | --- |
| `GET /.well-known/oauth-authorization-server` | Lets OAuth libraries find the other addresses |
| `GET /oauth/authorize` | Starts the sign-in. Takes `client_id`, `redirect_uri`, `state`, `code_challenge` (S256) and `provider` |
| `POST /oauth/token` | Trades the code. Client secret by HTTP Basic or in the body |
| `GET /oauth/userinfo` | Profile, with the `access_token` |
| `POST /oauth/revoke` | Signs out one `provider`, or everything, and deletes the container |
| `GET /v1/models` | Models of every provider the person connected |
| `POST /v1/chat/completions` | Chat with streaming and base64 images. The model name picks the provider |

## Deploy it

`docker-compose.deploy.yml` runs the website (3001), API (3000), example app (3002) and MongoDB in one container. Set `WEB_URL`, `API_URL` and `TODO_URL`, plus `COOKIE_DOMAIN=.example.com` when they share a domain. The other secrets are made on the first start and kept in the `aiuth_data` volume with the database, so back it up.

Only root in the container reaches the Docker socket. The API goes through `deploy/docker-guard.mjs`, which only lets it use its own sandbox containers.

## Plans

These are the limits of the hosted console. On your own server, change them in `packages/auth/src/plans.ts`.

| Plan | Per month | Apps | Connected users |
| --- | --- | --- | --- |
| Free | $0 | 1 | 5 |
| Pro | $19 | 5 | 50 |
| Scale | $79 | 20 | 300 |

A connected user is one person signed in to one app. After a downgrade, the oldest apps and users keep working and the rest are paused.

### Turn on Stripe

1. Put `STRIPE_SECRET_KEY` in `apps/server/.env` and run `bun run stripe:setup`. It creates the products and prices.
2. Add a webhook to `https://<server>/api/auth/stripe/webhook` with `checkout.session.completed` and `customer.subscription.created`, `.updated` and `.deleted`. Put its secret in `STRIPE_WEBHOOK_SECRET`. For local tests: `stripe listen --forward-to localhost:3000/api/auth/stripe/webhook`.
3. In Stripe's customer portal settings, let customers switch plans, and add both prices.

Without both values, everyone is on Free. If the website and the server are on different subdomains, set `COOKIE_DOMAIN=.example.com`.

## What's inside

| Folder | What it has |
| --- | --- |
| `apps/web` | Website, console and the sign-in page (React, TanStack Router) |
| `apps/server` | OAuth server and API (Elysia on Bun) |
| `apps/example` | Notepad, a small app that uses aiuth |
| `packages/gateway` | Sign-in flows, sandboxes and the OpenAI-compatible translation |
| `packages/client` | Small server-side client that the example uses |
| `packages/auth`, `packages/api`, `packages/db` | Console accounts and billing, tRPC routes, MongoDB models |
| `deploy` | The all-in-one image and the filter in front of the Docker socket |

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and report security problems [in private](SECURITY.md).

```bash
bun run check-types
bun run test
bun run build
```

## License

[MIT](LICENSE). The bundled fonts have their own licenses in `apps/web/public/fonts`. The provider marks belong to Anthropic and OpenAI.
