# aiuth

<p align="center">
  <a href="https://github.com/fountaii/aiuth/actions/workflows/ci.yml"><img src="https://github.com/fountaii/aiuth/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-c6f27a" alt="License: MIT"></a>
</p>

**Sign in with Claude, Codex and [30 other AIs](#providers)**, the way you sign in with Google. Your app learns who the person is and gets an OpenAI-compatible API that runs on their own AI account, in a Docker container of their own.

<p>
  <img src="docs/images/sign-in.png" width="49%" alt="The sign-in page of an app called Notepad, with a Claude button and a Codex button">
  <img src="docs/images/codex.png" width="49%" alt="The Codex step, with a one-time code already copied and a button that opens OpenAI in a new window">
</p>
<p>
  <img src="docs/images/providers.png" width="100%" alt="The 32 AI accounts that aiuth signs in with, beside the sign-in sheet of the chosen one">
</p>

- **Standard OAuth 2.0** with PKCE, so any OAuth library works.
- **OpenAI-compatible API** with streaming and images. Point the OpenAI SDK at it.
- **Official tools only.** The sign-in runs in each provider's real CLI, such as Claude Code or Codex, isolated in a container with its tools off.
- **You choose the providers**, app by app. Claude and Codex are on by default.
- **Console included** to create apps, see connections and charge for plans with Stripe.

[Run it](#run-it) · [Providers](#providers) · [Integrate it](#integrate-it) · [Deploy it](#deploy-it) · [Contribute](CONTRIBUTING.md)

> aiuth is an independent product. It is not affiliated with, endorsed by or sponsored by Anthropic, OpenAI or any other provider it signs in with. Their names and logos are trademarks of their respective owners.

## Before you launch

- **Provider terms.** Anthropic's [legal page for Claude Code](https://code.claude.com/docs/en/legal-and-compliance) doesn't allow third-party developers to offer Claude.ai login or to route requests through people's Free, Pro or Max credentials. A disclaimer doesn't change that. The other providers have their own rules, and a subscription is often only for the provider's own tools. Read them, and get permission or legal advice, before you offer this to the public.
- **Remote vs local sign-in.** When `BETTER_AUTH_URL` / `API_URL` is `localhost`, Claude and Codex use a 1-click loopback redirect. On remote deployments, aiuth automatically switches to Codex device-code authorization (`codex login --device-auth`) and Claude manual code paste (`claude auth login`), so the browser never hits an unreachable `localhost` callback. The other providers always work this way. The provider opens in its own browser window and closes when the sign-in ends.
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

## Providers

Claude and Codex are always on. To offer others, list their names in `SANDBOX_PROVIDERS` in `apps/server/.env`, build their images and restart the server:

```bash
SANDBOX_PROVIDERS=grok,kimi,copilot
```

```bash
bun run sandbox:build        # one image for each, from 300 MB to 1.6 GB
bun run provider:check grok  # optional: signs in with your own account and tries it
```

Then choose which ones each app offers, in its settings in the console. The console's own sign-in and the Notepad example stay with Claude and Codex.

**From AI companies**

| Provider | Name | CLI | Account | How people sign in |
| --- | --- | --- | --- | --- |
| Claude | `claude` | [Claude Code](https://claude.com/claude-code) | Claude | Approve on the provider's page |
| Codex | `codex` | [Codex CLI](https://openai.com/codex) | ChatGPT | Approve on the provider's page |
| Antigravity | `antigravity` | [Antigravity CLI](https://antigravity.google) | Google | Approve, then paste a code |
| GitHub Copilot | `copilot` | [GitHub Copilot CLI](https://github.com/features/copilot/cli) | GitHub | One-time code |
| Grok | `grok` | [Grok Build](https://x.ai) | xAI | One-time code |
| Kimi | `kimi` | [Kimi Code CLI](https://www.kimi.ai/code) | Kimi | One-time code |
| Qwen | `qwen` | [Qwen Code](https://github.com/QwenLM/qwen-code) | Alibaba Cloud | Paste an API key |
| MiniMax | `minimax` | [MiniMax Code](https://www.minimax.io) | MiniMax | One-time code |
| MiMo | `mimo` | [MiMo Code](https://platform.xiaomimimo.com) | Xiaomi MiMo | Approve, then paste a code |
| Mistral | `mistral` | [Mistral Vibe](https://mistral.ai/products/vibe) | Mistral | Paste an API key |
| CodeBuddy | `codebuddy` | [CodeBuddy Code](https://www.codebuddy.ai) | CodeBuddy | Approve on the provider's page |
| Kiro (preview) | `kiro` | [Kiro CLI](https://kiro.dev) | AWS Builder ID | One-time code |
| Qoder (preview) | `qoder` | [Qoder CLI](https://qoder.com) | Qoder | Approve on the provider's page |
| Devin (preview) | `devin` | [Devin CLI](https://devin.ai) | Devin | Approve, then paste a code |
| Factory (preview) | `droid` | [Factory Droid](https://factory.ai) | Factory | One-time code |
| Augment (preview) | `auggie` | [Auggie CLI](https://www.augmentcode.com) | Augment | Approve, then paste a code |
| Amp (preview) | `amp` | [Amp CLI](https://ampcode.com) | Amp | One-time code |
| DeepSeek | `deepseek` | [DeepSeek Harness](https://www.deepseek.com) | DeepSeek | Paste an API key |

**Open source tools that work with many models**

| Provider | Name | CLI | Account | How people sign in |
| --- | --- | --- | --- | --- |
| OpenCode | `opencode` | [OpenCode](https://opencode.ai) | OpenCode | One-time code |
| Cline | `cline` | [Cline CLI](https://cline.bot) | Cline | One-time code |
| Crush | `crush` | [Crush](https://charm.land) | Charm Hyper | One-time code |
| Hermes | `hermes` | [Hermes Agent](https://nousresearch.com) | Nous Portal | One-time code |
| Ollama (preview) | `ollama` | [Ollama](https://ollama.com) | Ollama | Approve on the provider's page |
| Pi | `pi` | [Pi](https://pi.dev) | OpenRouter | Paste an API key |
| Goose | `goose` | [Goose](https://goose-docs.ai) | OpenRouter | Paste an API key |
| LLM | `llm` | [LLM](https://llm.datasette.io) | OpenRouter | Paste an API key |
| OpenClaw | `openclaw` | [OpenClaw](https://openclaw.ai) | OpenRouter | Paste an API key |
| OpenHands | `openhands` | [OpenHands Agent Canvas](https://openhands.dev) | OpenRouter | Paste an API key |
| Aider | `aider` | [Aider](https://aider.chat) | OpenRouter | Paste an API key |
| Continue (retired) | `continue` | [Continue CLI](https://continue.dev) | OpenRouter | Paste an API key |
| Roo Code (retired) | `roo` | [Roo Code CLI](https://roocode.com) | OpenRouter | Paste an API key |
| Plandex (retired) | `plandex` | [Plandex](https://plandex.ai) | OpenRouter | Paste an API key |

Know this before you turn one on:

- **What was tested.** The sign-in of every provider was tested up to its own page, without an account. Every CLI except the ones marked *preview* also held a conversation with a pretend model, while an app tried to make it read files and run commands. No new provider was tested with a real account yet: run `bun run provider:check <name>` with yours first.
- **Email isn't proof.** Only Claude and Codex prove whose email it is. For the others `email_verified` is `false`, so never match accounts by email. To add one of them to a user who already signed in, get a `link_token` for that user's `connection_id` from `POST /oauth/link` and send it to `/oauth/authorize`.
- **Text only.** The other providers answer with text. They don't take images.
- **Retired.** Continue, Roo Code and Plandex were discontinued by their makers and get no more fixes. What runs here is their last version, with an OpenRouter key.
- **Not always the CLI.** Aider runs through its own Python package. OpenHands Agent Canvas and Plandex run their own servers inside the person's sandbox, closed to everyone else. Agent Canvas runs without its web page.
- **Memory.** Each connected person gets a sandbox of up to 1 GB, or 2 GB with OpenHands Agent Canvas.

## Integrate it

1. Create an app in the console with its redirect address, then add the buttons:

   ```html
   <a href="http://localhost:3000/oauth/authorize?client_id=app_...&provider=claude&state=RANDOM">Sign in with Claude</a>
   <a href="http://localhost:3000/oauth/authorize?client_id=app_...&provider=codex&state=RANDOM">Sign in with Codex</a>
   <!-- without provider, people choose -->
   <a href="http://localhost:3000/oauth/authorize?client_id=app_...&state=RANDOM">Connect my AI</a>
   ```

2. The person approves and returns to `redirect_uri?code=...&state=...`. Check `state`, then trade the code on your server within 5 minutes:

   ```bash
   curl http://localhost:3000/oauth/token \
     -u "$CLIENT_ID:$CLIENT_SECRET" \
     -d grant_type=authorization_code -d code=...
   ```

   The answer has `access_token`, `connection_id`, `providers` and `user` with `id`, `email`, `email_verified`, `name`, `username` and `plan`. Save `connection_id` with your user.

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
| `GET /oauth/authorize` | Starts the sign-in. Takes `client_id`, `redirect_uri`, `state`, `code_challenge` (S256), `provider` and `link_token` |
| `POST /oauth/token` | Trades the code. Client secret by HTTP Basic or in the body |
| `POST /oauth/link` | Takes the client secret and a `connection_id`, and returns a `link_token` for 10 minutes. With it, `/oauth/authorize` adds a provider to someone who already signed in |
| `GET /oauth/userinfo` | Profile, with the `access_token` |
| `POST /oauth/revoke` | Signs out one `provider`, or everything, and deletes the container |
| `GET /v1/models` | Models of every provider the person connected |
| `POST /v1/chat/completions` | Chat with streaming, and base64 images with Claude. Tools from the app are refused. The model picks the provider, or write `provider/model` |

## Deploy it

`docker-compose.deploy.yml` runs the website (3001), API (3000), example app (3002) and MongoDB in one container. Set `WEB_URL`, `API_URL` and `TODO_URL`, plus `COOKIE_DOMAIN=.example.com` when they share a domain. The other secrets are made on the first start and kept in the `aiuth_data` volume with the database, so back it up. Set `SANDBOX_PROVIDERS` to offer more [providers](#providers): their images are built after the first start, which takes a few minutes for each.

Only root in the container reaches the Docker socket. The API goes through `deploy/docker-guard.mjs`, which only lets it use its own sandbox containers.

## Plans

These are the limits of the hosted console. On your own server, change them in `packages/auth/src/plans.ts`.

| Plan | Per month | Apps | Connected users |
| --- | --- | --- | --- |
| Free | $0 | 1 | 5 |
| Pro | $19 | 5 | 50 |
| Scale | $79 | 20 | 300 |
| Custom | [Email us](mailto:support@aiuth.dev) | | |

A connected user is one person signed in to one app. After a downgrade, the oldest apps and users keep working and the rest are paused.

### Turn on Stripe

1. Put `STRIPE_SECRET_KEY` in `apps/server/.env` and run `bun run stripe:setup`. It creates the products and prices. The one-container deploy does this on every start. A restricted key needs write access to Products and Prices.
2. Add a webhook to `https://<server>/api/auth/stripe/webhook` with `checkout.session.completed` and `customer.subscription.created`, `.updated` and `.deleted`. Put its secret in `STRIPE_WEBHOOK_SECRET`. For local tests: `stripe listen --forward-to localhost:3000/api/auth/stripe/webhook`.
3. Save Stripe's [customer portal settings](https://dashboard.stripe.com/settings/billing/portal) once, or **Manage billing** and plan changes fail. There, let customers switch plans, and add both prices.

Without both values, everyone is on Free. If the website and the server are on different subdomains, set `COOKIE_DOMAIN=.example.com`.

## What's inside

| Folder | What it has |
| --- | --- |
| `apps/web` | Website, console and the sign-in page (React, TanStack Router) |
| `apps/server` | OAuth server and API (Elysia on Bun) |
| `apps/example` | Notepad, a small app that uses aiuth |
| `packages/gateway` | Sign-in flows, sandboxes and the OpenAI-compatible translation |
| `packages/client` | Small server-side client that the example uses |
| `packages/better-auth-aiuth` | [npm package](packages/better-auth-aiuth/README.md) that adds aiuth to a Better Auth app |
| `packages/ai-sdk-provider-aiuth` | Provider for the [AI SDK](https://ai-sdk.dev) |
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

[MIT](LICENSE). The bundled fonts have their own licenses in `apps/web/public/fonts`. The provider marks come from [Lobe Icons](https://github.com/lobehub/lobe-icons) and belong to their owners.
