# better-auth-aiuth

Lets people sign in to your [Better Auth](https://better-auth.com) app with an AI account they already have, through [aiuth](https://aiuth.dev). Your server then gets an OpenAI-compatible API that runs on that person's account.

aiuth is open source (MIT). Use the hosted server at `https://api.aiuth.dev`, or [run your own](https://github.com/fountaii/aiuth#run-it).

**Read [Provider terms](#provider-terms) before you offer this to the public.** Not every AI company allows it.

## Install

```bash
npm install better-auth-aiuth
```

It needs `better-auth` 1.7 or later, and a database in your Better Auth config.

## Set up the server

1. Create an app in the [aiuth console](https://aiuth.dev) and add this redirect address, with your own domain:

   ```
   https://your-app.com/api/auth/callback/aiuth
   ```

2. Put the app's credentials in your server's environment:

   ```bash
   AIUTH_CLIENT_ID=app_...
   AIUTH_CLIENT_SECRET=...
   ```

3. Add aiuth to the Generic OAuth plugin:

   ```ts
   // auth.ts
   import { betterAuth } from "better-auth";
   import { genericOAuth } from "better-auth/plugins";
   import { aiuth } from "better-auth-aiuth";

   export const auth = betterAuth({
     // your database and other options
     plugins: [
       genericOAuth({
         config: [
           aiuth({
             clientId: process.env.AIUTH_CLIENT_ID!,
             clientSecret: process.env.AIUTH_CLIENT_SECRET!,
           }),
         ],
       }),
     ],
   });
   ```

There are no new tables or columns, so you don't need a migration for this package.

| Option | What it does |
| --- | --- |
| `clientId`, `clientSecret` | Required. From the aiuth console |
| `baseURL` | Address of your own aiuth server. The default is `https://api.aiuth.dev` |
| `provider` | Goes straight to one AI, such as `"claude"` or `"codex"`. Without it, people choose |
| `providerId` | Name of this sign-in in Better Auth, and the end of the redirect address. The default is `"aiuth"` |
| `mapProfileToUser` | Changes what is saved in the user. See [Emails](#emails) |
| `redirectURI`, `disableSignUp`, `disableImplicitSignUp`, `overrideUserInfo` | The same as in [Generic OAuth](https://better-auth.com/docs/plugins/generic-oauth) |

What it uses in OAuth terms:

- **Callback URL:** `https://your-app.com/api/auth/callback/aiuth`. It ends with your `providerId`, if you changed it.
- **Scopes:** none. aiuth has no scopes, so the package sends none.
- **Token endpoint authentication:** `client_secret_post`, with PKCE (S256).

## Add the button

The normal Better Auth client is enough:

```ts
import { createAuthClient } from "better-auth/client";

const authClient = createAuthClient();

await authClient.signIn.social({ provider: "aiuth", callbackURL: "/dashboard" });
```

To have one button for each AI, name it in the click:

```ts
await authClient.signIn.social({
  provider: "aiuth",
  callbackURL: "/dashboard",
  additionalParams: { provider: "codex" },
});
```

The names are in the [list of providers](https://github.com/fountaii/aiuth#providers). Your app's settings in the aiuth console decide which ones are offered.

## Call the person's AI

Do this on the server. `getConnectionId` finds the user's connection, and `aiuthClientOptions` returns the `baseURL`, `apiKey` and `defaultHeaders` that the OpenAI SDK takes:

```ts
import OpenAI from "openai"; // npm install openai
import { aiuthClientOptions, getConnectionId } from "better-auth-aiuth";
import { auth } from "./auth";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Sign in first", { status: 401 });

  const connectionId = await getConnectionId(auth, session.user.id);
  if (!connectionId) return new Response("Connect your AI first", { status: 409 });

  const ai = new OpenAI(
    aiuthClientOptions({ connectionId, clientSecret: process.env.AIUTH_CLIENT_SECRET! }),
  );
  const { data: models } = await ai.models.list();
  const answer = await ai.chat.completions.create({
    model: models[0]!.id,
    messages: [{ role: "user", content: "Say hi" }],
  });
  return Response.json({ text: answer.choices[0]?.message.content });
}
```

If you changed `providerId`, pass it as the third argument: `getConnectionId(auth, userId, "my-id")`.

### Where the connection is kept

Every call to the AI needs the person's `connection_id`. aiuth also uses it as the person's ID, so Better Auth already saves it: it is the `accountId` of the row with `providerId: "aiuth"` in the `account` table. `getConnectionId` reads it from there. If a user has several aiuth connections, it returns the one they signed in with last.

The access token that Better Auth saves next to it only reads the person's profile. It can't call their AI.

### Keep these private

- **The client secret** is also the key of the AI API. Never send it, or the result of `aiuthClientOptions`, to the browser.
- **The `connection_id`** identifies the person to aiuth. Treat it like a password: keep it out of public pages, links, logs and analytics, and never accept one that comes from the browser. Better Auth's `listAccounts` shows signed-in users their own.

## Emails

- **Only Claude and Codex prove whose email it is.** For the other providers, `emailVerified` is `false`, and this package passes that on. Don't add `aiuth` to Better Auth's `trustedProviders` if you offer any of them: someone could then enter another user's account by using that user's email.
- **Same email as an existing user.** Better Auth decides what happens. By default it joins the accounts only when both sides have a verified email, and otherwise answers `account_not_linked`. To never join them by email, set `account.accountLinking.disableImplicitLinking` to `true`.
- **No email.** Some providers don't share one, and Better Auth then stops with `email_not_found`. To let those people in, give them a placeholder that can't receive mail:

  ```ts
  import { createHash } from "node:crypto";

  aiuth({
    // ...
    mapProfileToUser: (profile) => {
      if (profile.email) return {};
      // A hash, because the profile's id is the connection_id, which has to stay private.
      const name = createHash("sha256").update(profile.id).digest("hex").slice(0, 32);
      return { email: `${name}@users.invalid`, emailVerified: false };
    },
  });
  ```

## Use your own aiuth server

Pass its address in both places, without `/v1`:

```ts
aiuth({ clientId, clientSecret, baseURL: "https://aiuth.example.com" });
aiuthClientOptions({ connectionId, clientSecret, baseURL: "https://aiuth.example.com" });
```

Use the address of the API, not of the website. When you run aiuth on your computer, that is `http://localhost:3000`.

## Limits

- **Text.** Answers are text, with streaming. Images work only with Claude and Codex. No provider accepts tools (function calling) from your app: a request with `tools` is refused.
- **90 days.** A connection stops working 90 days after the last sign-in. The API then answers 401, and the person has to sign in again.
- **Signing out** of your app, or deleting the user, doesn't disconnect their AI. Call aiuth's [`POST /oauth/revoke`](https://github.com/fountaii/aiuth#integrate-it) for that.
- **Plans.** The hosted server limits how many people can connect to your app. See the [plans](https://github.com/fountaii/aiuth#plans).

## Provider terms

aiuth is not affiliated with Anthropic, OpenAI or the other providers, and it can't give you permission on their behalf.

- **Claude.** Anthropic [doesn't allow](https://code.claude.com/docs/en/legal-and-compliance) third-party apps to offer Claude.ai login or to send requests through people's Claude plans.
- **ChatGPT (Codex).** OpenAI's [documentation](https://developers.openai.com/siwc/token-sharing-open-source) covers open source and locally hosted apps. A paid or hosted app needs OpenAI's approval to use people's ChatGPT plans.
- **The others** have their own rules, and a subscription is often only for the provider's own tools.

Read the terms of each provider you turn on, and get permission or legal advice first.

## License

[MIT](https://github.com/fountaii/aiuth/blob/main/packages/better-auth-aiuth/LICENSE)
