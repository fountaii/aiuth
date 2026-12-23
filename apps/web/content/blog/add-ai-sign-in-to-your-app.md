---
title: How to add AI sign-in to your app in three steps
short: Add AI sign-in to your app
description: Add a button that signs people in with their own AI account, trade the code for a user, and call the model through an OpenAI-compatible API. With working code.
published: 2026-12-23
updated: 2026-12-23
order: 2
---
**To add AI sign-in, send the person to an authorization address, trade the code they come back with for a connection ID, and send that ID with each request to an OpenAI-compatible API.** It’s the OAuth 2.0 authorization code flow, so any app that has “Sign in with Google” already knows the shape.

The examples use [aiuth](/). Replace `https://api.aiuth.dev` with your own address if you host it yourself.

## Before you start

Create an app in the [console](/dashboard) and register your callback address. You get a `client_id`, which can be public, and a client secret, which stays on your server.

Then read the terms of the providers you want to offer. Some, [including Anthropic](https://code.claude.com/docs/en/legal-and-compliance), restrict the use of a personal subscription inside other people’s apps.

## 1. Add the button

The button is a link. `state` is a random value that you keep in the person’s session and compare when they return.

```html
<a href="https://api.aiuth.dev/oauth/authorize?client_id=app_...&provider=codex&state=RANDOM">
  Sign in with Codex
</a>
```

Leave `provider` out and people choose from the ones your app offers. You can add PKCE with `code_challenge` and `code_challenge_method=S256`. A mobile app still needs a server for the next step, because the client secret can’t ship inside the app.

## 2. Trade the code

The person approves on the provider’s page and returns to your callback with `code` and `state`. Check `state`, then trade the code on your server within five minutes:

```bash
curl https://api.aiuth.dev/oauth/token \
  -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d grant_type=authorization_code \
  -d code=THE_CODE
```

The answer has a `connection_id` and a `user` with `id`, `email`, `email_verified`, `name` and `plan`. Save the `connection_id` with your user.

Look at `email_verified` before you match accounts by email. When it’s `false`, the provider didn’t prove who owns the address, and matching by it would let someone into another person’s account.

## 3. Call the model

Use any OpenAI client. Change the address, use your client secret as the key and say whose account it is:

```ts
import OpenAI from "openai";

const ai = new OpenAI({
  baseURL: "https://api.aiuth.dev/v1",
  apiKey: process.env.AIUTH_CLIENT_SECRET,
  defaultHeaders: { "X-Connection-Id": user.connectionId },
});

const { data: models } = await ai.models.list();

const answer = await ai.chat.completions.create({
  model: models[0].id,
  messages: [{ role: "user", content: "Summarize this contract" }],
  stream: true,
});
```

The model picks the provider, so the same code works for everyone. `GET /v1/models` lists what the person can use.

## Handle the three errors people will see

| Status | What happened | What to show |
| --- | --- | --- |
| 401 | The provider signed the person out | The sign-in button again |
| 429 | Their account reached its usage limit | When to try again, or another provider |
| 502 | The provider failed or refused | A retry button |

## Let people leave

`POST /oauth/revoke` signs out one provider or everything, and deletes the container with the sign-in in it. Put it in your account settings.

## Questions

### Can I call the API from the browser?

No. The client secret would be visible to anyone. Call it from your server, and send your own session cookie from the browser to your server.

### Which providers can people sign in with?

Claude and Codex are always available in aiuth. Thirty more, such as Grok, Kimi, GitHub Copilot, OpenCode and Mistral, can be turned on by whoever runs the server, and each app chooses which ones to show.

### Does it work with the OpenAI SDK?

Yes. The API follows the Chat Completions format, with streaming. You change the base address, the key and one header.
