// Draws public/og/*.png, the previews that chats and social networks show, and the icon.
// Needs Chrome: bun run og [slug]. Set CHROME if it isn't found.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";

import { readPost } from "./blog-plugin";
import { Dots } from "./src/components/dots";

const here = import.meta.dir;
const chrome =
  process.env.CHROME ??
  ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((path) => Bun.file(path).size > 0);
if (!chrome) throw new Error("Chrome wasn't found. Set CHROME to its path.");
const work = mkdtempSync(join(tmpdir(), "og-"));
const font = pathToFileURL(join(here, "public/fonts/InterTight.woff2")).href;

async function draw(name: string, html: string, target: string, width: number, height: number) {
  const file = join(work, `${name}.html`);
  writeFileSync(file, html);
  const child = Bun.spawn([chrome as string, "--headless=new", "--hide-scrollbars", "--allow-file-access-from-files", `--user-data-dir=${join(work, name)}`, `--window-size=${width},${height}`, "--virtual-time-budget=2000", `--screenshot=${join(here, "public", target)}`, pathToFileURL(file).href], { stdout: "ignore", stderr: "ignore" });
  if ((await child.exited) !== 0) throw new Error(`${name} didn't render`);
}

const card = (title: string, seed: string) => `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:T;src:url(${font});font-weight:100 900}
html{background:linear-gradient(90deg,#070d0b 870px,#c6f27a 870px)}*{box-sizing:border-box;margin:0}body{width:1200px;height:630px;overflow:hidden;color:#eaf1ec;font:600 76px/1 T;letter-spacing:-.04em;display:grid;grid-template-columns:1fr 330px}
main{display:flex;flex-direction:column;justify-content:space-between;padding:64px 48px 58px 64px}h1{font:inherit;font-size:${title.length > 52 ? 72 : 86}px;text-wrap:balance}b{font-size:42px;font-weight:700}
aside{position:relative}svg{position:absolute;left:50%;top:50%;width:520px;height:289px;transform:translate(-50%,-50%) rotate(-90deg);fill:#9fcb58}.is-on{fill:#0b140e}</style>
<main><h1>${Bun.escapeHTML(title)}</h1><b>aiuth</b></main><aside>${renderToStaticMarkup(Dots({ seed }))}</aside>`;

const posts = readdirSync(join(here, "content/blog")).map((file) => readPost(join(here, "content/blog", file)));
const only = process.argv[2];
const jobs = [
  { slug: "default", title: "Sign in with Claude, Codex and 30 other AIs" },
  ...posts,
].filter(({ slug }) => !only || slug === only);
await Bun.$`mkdir -p ${join(here, "public/og")}`;
await Promise.all(jobs.map(({ slug, title }) => draw(slug, card(title, slug), `og/${slug}.png`, 1200, 630)));
if (!only) {
  const icon = await Bun.file(join(here, "public/favicon.svg")).text();
  await draw("icon", `<!doctype html><style>body{margin:0;background:#070d0b}svg{display:block;width:512px;height:512px}</style>${icon}`, "icon-512.png", 512, 512);
}
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`Drew ${jobs.length} images.`);
