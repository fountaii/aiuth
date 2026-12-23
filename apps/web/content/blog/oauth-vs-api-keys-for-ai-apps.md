---
title: OAuth or API keys: how should users connect an AI provider?
short: OAuth or API keys
description: OAuth is easier for people and simpler to revoke. API keys work with more providers and have clearer terms. A practical comparison for apps that use a customer’s own AI.
published: 2026-12-23
updated: 2026-12-23
order: 3
---
**Use an OAuth sign-in when the provider offers one and its terms allow your use. Ask for an API key when they don’t.** OAuth takes fewer steps and ends cleanly. A key works with almost every provider, but it’s a password that you now have to protect.

## Side by side

| | OAuth sign-in | API key |
| --- | --- | --- |
| Steps for the person | Click, approve | Find the settings, create a key, add credit, copy, paste |
| Tells you who they are | Often, with name and email | No |
| How it ends | Revoke one app | Delete the key, and everything that uses it stops |
| If it leaks | Short-lived tokens limit the damage | Works until someone notices |
| How it’s paid | Depends on the provider’s program | Per token |
| Terms | Check whether other apps are allowed | Usually made for other software |

## Why the paste step costs you users

An API key asks a person to leave your app, open a developer console, perhaps register a card, create a secret that’s shown once, and bring it back without losing it. People who write software do this every week. Most others have never seen that screen.

If your product needs a key, remove what friction you can. Link to the exact page that creates it, show what the key starts with, and test it as soon as it’s pasted.

## Why keys are still useful

- They work with providers that have no sign-in for other apps.
- They usually come with a spending limit that the person sets at the provider.
- Their terms normally expect programs, not people, to use them.

## How to store a key, if you must

1. Never save it in the browser, in a log or in an address.
2. Encrypt it with a key that isn’t in the same database.
3. Show only its last characters after it’s saved.
4. Give people a button that deletes it, and tell them that it keeps working at the provider until they delete it there too.

## The device code, a third option

Command-line tools often use a one-time code: the person opens the provider’s page, types a short code and approves. It works without a redirect address, but it can be abused. Someone can send you their code and ask you to approve it, so only approve a code when you started the sign-in yourself.

## Using both

Many products end up offering a sign-in for the providers that have one and a key for the rest. [aiuth](/) puts both behind one button: the person sees the right steps for the provider they pick, and your code calls [the same API](/blog/add-ai-sign-in-to-your-app) either way.

## Questions

### Is OAuth safer than an API key?

Usually. OAuth access can be limited to one app, expires and can be revoked without breaking anything else. A long-lived key works for anyone who has it until it’s deleted.

### Can I get a person’s email from an API key?

Not reliably. A key proves that someone can spend from an account, not who they are. Use a separate sign-in if you need an identity.

### Do all AI providers support OAuth for other apps?

No. Some offer it only for their own tools, some have a program that you apply to, and some only offer keys.
