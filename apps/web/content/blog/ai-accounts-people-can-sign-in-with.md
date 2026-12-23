---
title: 32 AI accounts and tools people can sign in with
short: 32 AI accounts, compared
description: Claude, Codex, Grok, Kimi, Copilot, OpenCode and 26 more: whose account each one uses, and whether people approve on a page, enter a code or paste an API key.
published: 2026-12-23
updated: 2026-12-23
order: 6
---
**There are four ways to connect an AI account to another app: approve on the provider’s page, type a one-time code there, bring a code back, or paste an API key.** This list shows which one applies to each of the 32 providers in [aiuth](/), as of December 2026.

## From AI companies

| Provider | Account | How people sign in |
| --- | --- | --- |
| Claude | Claude | Approve on the provider’s page |
| Codex | ChatGPT | Approve on the provider’s page |
| Antigravity | Google | Approve, then paste a code |
| GitHub Copilot | GitHub | One-time code |
| Grok | xAI | One-time code |
| Kimi | Kimi | One-time code |
| Qwen | Alibaba Cloud | Paste an API key |
| MiniMax | MiniMax | One-time code |
| MiMo | Xiaomi MiMo | Approve, then paste a code |
| Mistral | Mistral | Paste an API key |
| CodeBuddy | CodeBuddy | Approve on the provider’s page |
| DeepSeek | DeepSeek | Paste an API key |
| Kiro (preview) | AWS Builder ID | One-time code |
| Qoder (preview) | Qoder | Approve on the provider’s page |
| Devin (preview) | Devin | Approve, then paste a code |
| Factory (preview) | Factory | One-time code |
| Augment (preview) | Augment | Approve, then paste a code |
| Amp (preview) | Amp | One-time code |

Claude and Codex ask for a code instead when aiuth runs on a public address: Claude gives one to paste, and Codex shows one to type.

## Open source tools

| Tool | Account | How people sign in |
| --- | --- | --- |
| OpenCode | OpenCode | One-time code |
| Cline | Cline | One-time code |
| Crush | Charm Hyper | One-time code |
| Hermes | Nous Portal | One-time code |
| Ollama (preview) | Ollama | Approve on the provider’s page |
| Pi, Goose, LLM, OpenClaw, OpenHands, Aider | OpenRouter | Paste an API key |
| Continue, Roo Code, Plandex (retired) | OpenRouter | Paste an API key |

*Preview* means that the sign-in was tested up to the provider’s page, but not a conversation. *Retired* means that its makers stopped developing it, and the last version still runs.

The new providers were tested with a pretend model, not yet with a real account of each one.

## How to choose which ones to offer

1. **Start from your users.** Two or three accounts that they already have beat a long list.
2. **Read the terms.** Being able to connect an account doesn’t mean that the provider allows it in your product. [Anthropic’s rules](https://code.claude.com/docs/en/legal-and-compliance), for example, restrict it.
3. **Prefer fewer steps.** An approval on a page takes less effort than a key.
4. **Don’t trust every email.** In aiuth, only Claude and Codex prove whose email it is.

## Questions

### Which AI accounts work without an API key?

In aiuth, all except Qwen, Mistral, DeepSeek and the tools that use OpenRouter. People approve on a page or type a one-time code.

### Can one person connect more than one AI account?

Yes. In aiuth, the accounts join one user, and the model you ask for decides which one answers.

### What is a one-time code sign-in?

The app shows a short code. The person opens the provider’s page, types it and approves. Only approve a code when you started the sign-in yourself.
