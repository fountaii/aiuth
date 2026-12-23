// Registers the example app and writes its credentials to apps/example/.env
import { App } from "@oauth/db/models/kit.model";

import { kit } from "../src/services";

const redirectUri = process.env.EXAMPLE_REDIRECT_URI ?? "http://localhost:3002/callback";
const file = process.env.EXAMPLE_ENV_FILE ?? new URL("../../example/.env", import.meta.url);

// Not a real account, so the example doesn't use up anyone's plan.
const ownerId = "system";

for (const old of await App.find({ redirectUris: redirectUri }).lean())
  await kit.removeApp(old.ownerId, String(old._id));
const app = await kit.createApp(ownerId, { name: "Notepad", redirectUris: [redirectUri] });
await Bun.write(
  file,
  [
    `KIT_URL=${kit.config.publicUrl}`,
    `KIT_WEB_URL=${kit.config.webUrl}`,
    `KIT_CLIENT_ID=${app.clientId}`,
    `KIT_CLIENT_SECRET=${app.clientSecret}`,
    `KIT_REDIRECT_URI=${redirectUri}`,
    "",
  ].join("\n"),
);
console.log(`Example app ready: ${app.clientId}`);
process.exit(0);
