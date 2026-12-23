# Contributing

Bug reports, fixes and ideas are welcome. For a large change, [open an issue](https://github.com/fountaii/aiuth/issues) first so we can agree on the approach.

## Set up

Follow [Run it](README.md#run-it) in the README. The tests need MongoDB (`bun run db:start`). The sandbox tests also need Docker and the image from `bun run sandbox:build`.

## Before you open a pull request

```bash
bun run check-types
bun run test
bun run build
```

- Keep each pull request to one change, and say what it does and how you checked it.
- Add or update a test when you change behavior in `packages/`.
- Add a screenshot when you change the interface.
- When you change what is stored about people, update `apps/web/src/routes/privacy.tsx` too.
- Never commit `.env` files, tokens or real sign-in codes, and remove them from logs and screenshots.

## Add a provider

Each provider is the vendor's own CLI, or its package or server, in an image of its own:

1. Describe it in `packages/gateway/src/catalog.ts`. The website, the console and the API read this.
2. Say how it signs in, how it answers and how its tools are turned off in `packages/gateway/src/sandbox/agents.ts`.
3. Pin its version, with checksums, in `packages/gateway/src/sandbox/agent-images.ts`.
4. Point it at the pretend model in `SETUP`, in `packages/gateway/test/agents.test.ts`, and run `AGENTS=<name> bun test test/agents.test.ts` in `packages/gateway`. The test attacks the CLI through its messages, so a provider without it stays `preview`.
5. Run `bun run provider:check <name>` with your own account, and say in the pull request what it printed. Leave out your email.
6. Add its mark to `apps/web/public/providers` and a row to the README.

A CLI that can't turn off its tools can't be added: an app would get a shell next to the person's sign-in.

Report security problems [in private](SECURITY.md), not in an issue. By contributing, you agree that your work is released under the [MIT License](LICENSE).

## Write a blog post

Add a Markdown file to `apps/web/content/blog`, with the same fields at the top as the others. Its name is the address. Under `## Questions`, each `###` is a question that search engines can show with its answer. Then run `bun run og <name>` in `apps/web`, which needs Chrome, to draw its preview image. The build adds the post to the blog, `sitemap.xml` and `llms.txt`.
