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

Report security problems [in private](SECURITY.md), not in an issue. By contributing, you agree that your work is released under the [MIT License](LICENSE).
