// Writes the .env files for local development, with fresh secrets. It never changes an existing file.
import { randomBytes } from "node:crypto";

const files = {
  "apps/server/.env": [
    `BETTER_AUTH_SECRET=${randomBytes(32).toString("hex")}`,
    "BETTER_AUTH_URL=http://localhost:3000",
    "CORS_ORIGIN=http://localhost:3001",
    "DATABASE_URL=mongodb://root:password@localhost:27018/oauth?authSource=admin",
    `VAULT_KEY=${randomBytes(32).toString("base64")}`,
    "SANDBOX_DRIVER=docker",
  ],
  "apps/web/.env": ["VITE_SERVER_URL=http://localhost:3000"],
};

for (const [path, lines] of Object.entries(files)) {
  const file = Bun.file(new URL(`../${path}`, import.meta.url));
  if (await file.exists()) {
    console.log(`${path} already exists, left as it is`);
    continue;
  }
  await Bun.write(file, `${lines.join("\n")}\n`);
  console.log(`${path} created`);
}
