// Tells Bing, Yandex and the others which pages changed since the last deploy (indexnow.org).
// The key isn't a secret: they read it from the site, to know that its owner sent the list.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const KEY = "790dcfa96de97d525105f0be0e2b9a84";
const {
  WEB_URL,
  DIST = "/app/apps/web/dist",
  SENT = "/data/aiuth/indexnow.json",
  ENDPOINT = "https://api.indexnow.org/indexnow",
} = process.env;

const site = new URL(WEB_URL).origin;
const urls = [...readFileSync(`${DIST}/sitemap.xml`, "utf8").matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url);
// The sitemap has the address of the official site, and a copy can't speak for it.
if (urls.some((url) => new URL(url).origin !== site)) process.exit(0);

// The names of scripts and styles change in every build, even when the page doesn't.
const now = Object.fromEntries(
  urls.map((url) => {
    const html = readFileSync(`${DIST}${new URL(url).pathname.replace(/\/$/, "")}/index.html`, "utf8");
    return [url, createHash("sha256").update(html.replace(/\/assets\/[^"]+/g, "")).digest("hex")];
  }),
);
let before = {};
try {
  before = JSON.parse(readFileSync(SENT, "utf8"));
} catch {}
// Pages that no longer exist are sent too, so that they leave the results.
const changed = [...new Set([...urls, ...Object.keys(before)])].filter((url) => now[url] !== before[url]);
if (!changed.length) process.exit(0);

// The new container takes a while to receive visits. Before that, the key isn't there to be read.
const isPublic = () =>
  fetch(`${site}/${KEY}.txt`, { signal: AbortSignal.timeout(5000) }).then(async (r) => r.ok && (await r.text()).trim() === KEY, () => false);
let tries = 40;
while (!(await isPublic())) {
  if (!--tries) {
    console.log(`IndexNow: ${site} isn't public yet. The next start tries again.`);
    process.exit(0);
  }
  await sleep(15_000);
}

try {
  const answer = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(site).host, key: KEY, keyLocation: `${site}/${KEY}.txt`, urlList: changed }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!answer.ok) throw new Error(`${answer.status} ${(await answer.text()).slice(0, 200)}`);
  writeFileSync(SENT, JSON.stringify(now));
  console.log(`IndexNow: sent ${changed.length} pages (${answer.status}).`);
} catch (error) {
  console.log(`IndexNow didn't take the pages: ${error.message}. The next start tries again.`);
}
