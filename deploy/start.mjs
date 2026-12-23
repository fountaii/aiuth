// Starts every part of aiuth in one container, each with only the access that it needs.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";

const need = (name) => {
  const value = process.env[name]?.replace(/\/+$/, "");
  if (!value) throw new Error(`${name} is missing.`);
  return value;
};
const WEB_URL = need("WEB_URL");
const API_URL = need("API_URL");
const TODO_URL = need("TODO_URL");
const PREFIX = "aiuth";
const IMAGE = "agent-login-sandbox:0.3";
const PROVIDERS = process.env.SANDBOX_PROVIDERS ?? "";
const GUARD = "/run/docker-guard.sock";

const idOf = (user, flag) => Number(spawnSync("id", [flag, user]).stdout.toString());
const user = (name) => ({ uid: idOf(name, "-u"), gid: idOf(name, "-g") });
const aiuth = user("aiuth");
const site = user("site");
const mongo = user("mongodb");

const folder = (path, owner) => {
  mkdirSync(path, { recursive: true });
  chownSync(path, owner.uid, owner.gid);
  chmodSync(path, 0o700);
};
mkdirSync("/data", { recursive: true });
folder("/data/db", mongo);
folder("/data/aiuth", aiuth);

// Made once and kept in the volume. Without the same VAULT_KEY, stored sign-ins can't be read.
const secretsFile = "/data/secrets.json";
if (!existsSync(secretsFile))
  writeFileSync(
    secretsFile,
    JSON.stringify({
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      VAULT_KEY: randomBytes(32).toString("base64"),
    }),
    { mode: 0o600 },
  );
const secrets = JSON.parse(readFileSync(secretsFile, "utf8"));

const base = { PATH: process.env.PATH, NODE_ENV: "production", LANG: "C.UTF-8" };
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  // MongoDB needs a moment to close its files.
  Promise.all(children.map((child) => child.exitCode ?? child.signalCode ?? new Promise((done) => child.once("exit", done)))).then(
    () => process.exit(code),
  );
  setTimeout(() => process.exit(code), 9000);
}
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => stop(0));

function run(name, command, args, { owner, env = {}, cwd = "/app" } = {}) {
  const home = owner === aiuth ? "/home/aiuth" : owner === site ? "/home/site" : "/root";
  const child = spawn(command, args, {
    cwd,
    env: { ...base, HOME: home, ...env },
    stdio: ["ignore", "inherit", "inherit"],
    ...(owner ?? {}),
  });
  children.push(child);
  child.once("exit", (code) => {
    if (stopping) return;
    console.error(`${name} stopped (${code}). Restarting everything.`);
    stop(1);
  });
  return child;
}
async function port(number) {
  for (let i = 0; i < 240; i++) {
    const open = await new Promise((done) => {
      const socket = net.connect(number, "127.0.0.1", () => (socket.destroy(), done(true)));
      socket.once("error", () => done(false));
    });
    if (open) return;
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`Nothing answered on port ${number}.`);
}

try {
  const buildImages = { cwd: "/app", env: { ...base, HOME: "/root", SANDBOX_IMAGE: IMAGE, SANDBOX_PROVIDERS: PROVIDERS } };
  const listed = spawnSync("bun", ["run", "scripts/sandbox-build.ts", "--list"], { ...buildImages, stdio: ["ignore", "pipe", "inherit"] });
  if (listed.status !== 0) throw new Error("SANDBOX_PROVIDERS has a name that doesn't exist.");
  const images = listed.stdout.toString().split("\n").filter(Boolean);
  if (spawnSync("docker", ["image", "inspect", IMAGE], { stdio: "ignore" }).status !== 0) {
    console.log("Building the sandbox image. This only happens once.");
    const built = spawnSync("docker", ["build", "-t", IMAGE, "/app/packages/gateway/sandbox-image"], { stdio: "inherit" });
    if (built.status !== 0) throw new Error("The sandbox image didn't build. Is the Docker socket mounted?");
  }

  run("mongod", "mongod", ["--dbpath", "/data/db", "--bind_ip", "127.0.0.1", "--quiet", "--wiredTigerCacheSizeGB", "0.25", "--logpath", "/data/db/mongod.log"], { owner: mongo });
  run("docker-guard", "node", ["/app/deploy/docker-guard.mjs"], {
    env: { GUARD_SOCKET: GUARD, GUARD_PREFIX: PREFIX, GUARD_IMAGES: images.join(","), GUARD_UID: String(aiuth.uid) },
  });
  await port(27017);

  const serverEnv = {
    ...secrets,
    BETTER_AUTH_URL: API_URL,
    CORS_ORIGIN: WEB_URL,
    COOKIE_DOMAIN: process.env.COOKIE_DOMAIN ?? "",
    DATABASE_URL: "mongodb://127.0.0.1:27017/oauth",
    SANDBOX_DRIVER: "docker",
    SANDBOX_IMAGE: IMAGE,
    SANDBOX_PROVIDERS: PROVIDERS,
    SANDBOX_PREFIX: PREFIX,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY ?? "",
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET ?? "",
    DOCKER_HOST: `unix://${GUARD}`,
  };
  const inServer = { owner: aiuth, env: serverEnv, cwd: "/app/apps/server" };

  // Registers the example app once, so that people stay connected to it between deploys.
  const exampleFile = "/data/aiuth/example.env";
  const callback = `${TODO_URL}/callback`;
  const example = () =>
    existsSync(exampleFile)
      ? Object.fromEntries(readFileSync(exampleFile, "utf8").split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]))
      : {};
  if (example().KIT_REDIRECT_URI !== callback) {
    const seeded = spawnSync("bun", ["run", "scripts/seed-example.ts"], {
      cwd: inServer.cwd,
      ...aiuth,
      env: { ...base, HOME: "/home/aiuth", ...serverEnv, EXAMPLE_REDIRECT_URI: callback, EXAMPLE_ENV_FILE: exampleFile },
      stdio: ["ignore", "inherit", "inherit"],
    });
    if (seeded.status !== 0) throw new Error("The example app wasn't registered.");
  }

  // Adds the prices that are missing in Stripe. Without them, nobody can subscribe, but the rest works.
  if (serverEnv.STRIPE_SECRET_KEY) {
    const prices = spawnSync("bun", ["run", "scripts/stripe-setup.ts"], {
      cwd: inServer.cwd,
      ...aiuth,
      env: { ...base, HOME: "/home/aiuth", ...serverEnv },
      stdio: ["ignore", "inherit", "inherit"],
      timeout: 30_000,
    });
    if (prices.status !== 0) console.error("The prices weren't checked in Stripe. The key needs write access to Products and Prices.");
  }

  run("server", "bun", ["dist/index.mjs"], inServer);
  run("website", "bun", ["/app/deploy/web.ts"], { owner: site });
  // It calls the API inside the container, and sends people to the public addresses.
  run("example", "bun", ["src/index.ts"], {
    owner: site,
    cwd: "/app/apps/example",
    env: { ...example(), KIT_URL: "http://127.0.0.1:3000", KIT_WEB_URL: WEB_URL },
  });
  await Promise.all([port(3000), port(3001), port(3002)]);
  console.log(`aiuth is ready: ${WEB_URL}`);

  // Only aiuth.dev sends anything. If it fails, nothing else notices.
  spawn("node", ["/app/deploy/indexnow.mjs"], { ...aiuth, env: { ...base, HOME: "/home/aiuth", WEB_URL }, stdio: ["ignore", "inherit", "inherit"] }).once("error", console.error);

  // Each of these takes a few minutes the first time. Until its image is there, a provider's
  // sign-in says that it didn't open, and everything else works.
  if (images.length > 1)
    spawn("bun", ["run", "scripts/sandbox-build.ts", "--missing"], { ...buildImages, stdio: ["ignore", "inherit", "inherit"] }).once(
      "exit",
      (code) => console.log(code === 0 ? "Every provider's image is ready." : "Some provider images didn't build. See above."),
    );
} catch (error) {
  console.error(error);
  stop(1);
}
