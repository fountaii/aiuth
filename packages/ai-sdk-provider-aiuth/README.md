# AI SDK - aiuth Provider

[AI SDK](https://ai-sdk.dev) provider for [aiuth](https://aiuth.dev). aiuth lets people connect an AI account they already have to your app, such as Claude, ChatGPT through Codex, or GitHub Copilot. This package calls that account with `generateText` and `streamText`.

Read the [limits](#limits) before you build on it: there is no tool calling, and some providers don't allow this use of their plans.

## Setup

```bash
npm install ai-sdk-provider-aiuth ai zod
```

It needs AI SDK 7 and Node.js 22 or later.

1. Create an app in the [aiuth console](https://aiuth.dev), or on [your own server](https://github.com/fountaii/aiuth#run-it).
2. Put its client secret in the environment of your server:

   ```bash
   AIUTH_CLIENT_SECRET=sec_...
   ```

3. Add the [sign-in](https://github.com/fountaii/aiuth#integrate-it). When a person finishes it, your server gets a `connection_id`. Save it with your user.

## Usage

Say whose account to use with each model:

```ts
import { generateText } from "ai";
import { aiuth } from "ai-sdk-provider-aiuth";

const { text } = await generateText({
  model: aiuth("claude-sonnet-5-6", { connectionId: user.connectionId }),
  prompt: "Write a haiku about the sea.",
});
```

`streamText` works the same way:

```ts
import { streamText } from "ai";
import { aiuth } from "ai-sdk-provider-aiuth";

const result = streamText({
  model: aiuth("codex/gpt-6-luna", { connectionId: user.connectionId }),
  prompt: "Write a haiku about the sea.",
});

for await (const delta of result.textStream) process.stdout.write(delta);
```

**Only use this package on your server.** The client secret reaches the account of everyone who connected to your app. Take the connection ID from your own session or database, never from what the browser sends.

## Settings

```ts
import { createAiuth } from "ai-sdk-provider-aiuth";

const aiuth = createAiuth({ baseURL: "http://localhost:3000/v1" });
```

| Setting | What it is |
| --- | --- |
| `clientSecret` | Your app's client secret. Defaults to `AIUTH_CLIENT_SECRET` |
| `baseURL` | Address of the API. Defaults to `https://api.aiuth.dev/v1`. Change it if you host aiuth yourself |
| `connectionId` | Used by the models that don't set their own |
| `headers` | Extra headers for every request |
| `fetch` | Replaces the global `fetch`, for example in tests |

A model without a connection ID throws a `LoadSettingError` when you create it.

## Models

The models depend on the accounts that the person connected. List them with:

```bash
curl https://api.aiuth.dev/v1/models \
  -H "Authorization: Bearer $AIUTH_CLIENT_SECRET" \
  -H "X-Connection-Id: $CONNECTION_ID"
```

Use the `id` as it is, or put the provider's name first when the person connected more than one: `claude/claude-sonnet-5-6`. The names are in the [list of providers](https://github.com/fountaii/aiuth#providers), and they are also the `owned_by` of each model.

## Limits

- **Claude plans.** Anthropic [doesn't permit](https://code.claude.com/docs/en/legal-and-compliance) third-party developers to offer Claude.ai login in their apps, or to route requests through people's Free, Pro, Max or Ultra plans. aiuth doesn't change that. Get Anthropic's permission before you offer Claude to other people.
- **ChatGPT plans.** OpenAI documents their use for open source apps that run locally. Paid or hosted apps need OpenAI's approval first, [starting with its interest form](https://developers.openai.com/siwc/token-sharing-open-source).
- **Other providers** have terms of their own. Read them before you offer one.
- **No tool calling.** Every provider answers with text only. A request with `tools` fails with a 400 error.
- **Images** only work with Claude, in the latest message. The other providers refuse them there. No provider takes PDF or audio files.
- **Settings.** `temperature`, `topP`, `maxOutputTokens`, `stopSequences`, `seed` and the penalties are left out of the request, and the AI SDK warns you.
- **Reasoning.** `reasoning` works with Claude, from `low` to `max`, and with Codex. Many of the others refuse it. The reasoning itself isn't returned.
- **Structured output.** `Output.object()` sends your schema. Claude and Codex get it through their own setting for this. The others only get it as an instruction, so the answer may not follow it.
- **Conversations** must end with a message from the user.
- **Text only.** There are no embedding, image generation or speech models.

## Errors

A refused request throws the AI SDK's `APICallError`, with aiuth's message, `statusCode` and `data.error.code`:

| Status | `code` | What to do |
| --- | --- | --- |
| 400 | `unsupported_parameter` | Remove what the message names |
| 401 | `invalid_token` | Check the secret and the connection ID. The person may have disconnected |
| 401 | `provider_reconnect_required` | Ask the person to sign in again |
| 402 | `app_paused`, `user_paused` | Your aiuth plan is over its limit |
| 429 | `usage_limit_exceeded`, `rate_limit_exceeded` | The person reached a limit of their own account |

The AI SDK retries 429 and 5xx errors twice. Set `maxRetries: 0` to stop that.

## License

[MIT](LICENSE). aiuth is an independent product. It isn't affiliated with or endorsed by Anthropic, OpenAI, Vercel or any other provider.
