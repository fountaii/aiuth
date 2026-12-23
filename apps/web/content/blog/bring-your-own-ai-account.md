---
title: What “bring your own AI account” means, and when to use it
short: Bring your own AI account
description: Three ways to pay for the AI in your product: you pay for tokens, users paste an API key, or users sign in with their own AI account. How each works and when it fits.
published: 2026-12-23
updated: 2026-12-23
order: 1
---
**Bring your own AI account means that people sign in to your app with an AI account they already have, and your app’s requests run on that account.** You don’t resell tokens, and they don’t manage keys. It works like “Sign in with Google”, except that the app also gets permission to ask the AI for answers.

## The three ways to pay for AI in an app

| | You pay for tokens | Users paste an API key | Users sign in with an account |
| --- | --- | --- | --- |
| Who pays the AI provider | You | The user, per token | The user, through the account or key they connect |
| What the user does | Nothing | Creates a key and copies it | Clicks a button and approves |
| What you store | Your own key | Every user’s key | A connection ID and your app’s secret |
| Your cost as usage grows | Grows with every request | Flat | Flat |
| Main risk | One heavy user costs more than they pay | A leaked key can be spent by anyone | The provider’s terms may not allow it |

## When paying for tokens yourself is right

Pay for the tokens when AI is a small part of the product, when you need one model with a predictable result, or when your users have never heard of an AI account. The bill is yours, so set a limit per user from the first day.

## When users should bring an account

It fits products whose users already pay for AI:

- Developer tools and editors
- Writing and research tools for heavy users
- Open source and self-hosted software, where nobody is there to pay a token bill
- Small products that can’t predict how much each person will use

The price of your product then covers your product. A person who sends a thousand requests a day costs you the same as one who sends ten.

## What to check first

**The provider’s terms.** A subscription is often sold for the provider’s own tools only. Anthropic’s [legal page for Claude Code](https://code.claude.com/docs/en/legal-and-compliance), for example, says that third-party developers may not offer Claude.ai login in their applications or route requests through people’s Free, Pro or Max credentials without its permission. Providers that work with API keys tend to expect use from other software. Read the terms of each one you plan to offer.

**Limits.** Your app shares the account’s usage limits with everything else the person does. Show a clear message when the limit is reached, and let them connect a second provider.

**Trust.** Say what your app will do with the account before the button, not after.

## How aiuth does it

[aiuth](/) adds the button and an OpenAI-compatible API behind it. Each person’s sign-in stays in a container of its own, and your server only holds one secret and a connection ID. It’s [open source](https://github.com/fountaii/aiuth) under the MIT license. The [integration guide](/blog/add-ai-sign-in-to-your-app) shows the whole flow.

## Questions

### Is bringing your own account the same as bringing your own key?

No. With your own key, the person creates an API key and pays per token. With your own account, they approve access on the provider’s page and the usage counts toward that account. Some providers only offer keys, so a product can support both.

### Does the app see the person’s password?

It shouldn’t. The password is typed on the provider’s own page. The app receives an identifier and permission to make requests.

### Who pays when a user brings their own AI account?

The user does, through the account they connected. The app’s developer pays only for running the app and the sign-in service.
