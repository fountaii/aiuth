---
title: One OpenAI-compatible API for many AI providers
short: One API, many providers
description: What “OpenAI-compatible” covers, what differs between providers, and how to write one integration that works with Claude, Codex, Grok, Kimi and others.
published: 2026-12-23
updated: 2026-12-23
order: 4
---
**An OpenAI-compatible API accepts the same requests as OpenAI’s Chat Completions endpoint, so existing clients work after you change the base address and the key.** It lets one integration reach many models. It doesn’t make the models behave the same.

## What stays the same

- `POST /v1/chat/completions` takes `model` and `messages`
- `stream: true` returns the answer in pieces, as server-sent events
- `GET /v1/models` lists the models
- Errors come back as `{ "error": { "message", "type", "code" } }`

That’s enough for the official OpenAI libraries and for most tools that let you set a base address.

## What still differs

**Settings.** `temperature`, `top_p` and `max_tokens` aren’t available everywhere. A good gateway refuses a setting it can’t honor, because ignoring it silently gives you results you can’t explain.

**Tools.** Function calling has the same shape on paper and different habits in practice. Test each model with your real functions.

**Images.** Some providers take them, some only take text.

**Token counts.** Every provider counts in its own way, and some don’t report it. Don’t base a bill on numbers you can’t compare.

**Limits.** An account with a subscription has windows of use, not a price per token. A `429` may last seconds or hours.

## Write code that survives a change of model

1. Ask `/v1/models` what exists. Don’t write a model’s name in your code.
2. Keep your prompts short and explicit. Tricks for one model rarely move to another.
3. Treat `usage` as optional.
4. Handle `401`, `429` and `502` apart from each other. They need different messages.
5. Keep a small set of real prompts and run it when you add a provider.

## Example

With [aiuth](/), the person’s account decides which models exist, and the model decides which provider answers:

```ts
const ai = new OpenAI({
  baseURL: "https://api.aiuth.dev/v1",
  apiKey: process.env.AIUTH_CLIENT_SECRET,
  defaultHeaders: { "X-Connection-Id": connectionId },
});

const { data } = await ai.models.list();
```

When two providers have a model with the same name, write `provider/model`.

## Gateway, router or sign-in?

These solve different problems. A **router** sends your requests to many models and bills you. A **gateway** sits in front of your own keys and adds logs and limits. A **sign-in** such as aiuth uses the account of the person in front of your app. You can combine them.

## Questions

### Does OpenAI-compatible mean it uses OpenAI?

No. It only describes the format of the requests and answers. The model can come from any provider.

### Can I use the OpenAI SDK with other models?

Yes, when the other service has an OpenAI-compatible address. Set `baseURL` and `apiKey` when you create the client.

### Which features does aiuth’s API support?

Chat with streaming, a list of models, and images with Claude. The other providers answer with text only, and none of them accepts tools from your app.
