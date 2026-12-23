# Security

aiuth handles sign-ins to other people's AI accounts, so please report problems in private.

Use [Report a vulnerability](https://github.com/fountaii/aiuth/security/advisories/new) on GitHub. Don't open a public issue. Include the steps to reproduce it and what an attacker could do. Only test with your own accounts and your own installation.

Fixes go to the `main` branch. There are no older versions with support.

## If you host aiuth

- Back up `VAULT_KEY` and keep it secret. It encrypts the provider data in the database.
- Don't give the API direct access to the Docker socket. `deploy/docker-guard.mjs` limits what it can ask for.
- Use HTTPS for the website and the API.
