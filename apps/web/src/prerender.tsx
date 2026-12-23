// Runs after the build. Writes the public pages as HTML, because many crawlers, the ones of AI
// assistants among them, don't run JavaScript. Also writes the sitemap and llms.txt.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { renderToString } from "react-dom/server";

import { POSTS } from "./lib/blog";
import { FAQ, HOME } from "./lib/home";
import { LEGAL } from "./lib/legal";
import { PROVIDERS, PROVIDER_IDS, statusOf } from "./lib/providers";
import { GITHUB_URL, SITE_URL } from "./lib/site";
import { makeRouter } from "./router";

const DIST = join(import.meta.dirname, "..", "dist");
const template = readFileSync(join(DIST, "index.html"), "utf8");
const legalDate = new Date(`${LEGAL.updated} UTC`).toISOString().slice(0, 10);
const newest = POSTS.map((post) => post.updated).sort().at(-1) as string;
const pages = [
  { path: "/", updated: newest },
  { path: "/blog", updated: newest },
  ...POSTS.map((post) => ({ path: `/blog/${post.slug}`, updated: post.updated })),
  { path: "/terms", updated: legalDate },
  { path: "/privacy", updated: legalDate },
];

const write = (file: string, text: string) => {
  const target = join(DIST, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
};
const escape = (value: unknown) =>
  String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
const attributes = (tag: object) =>
  Object.entries(tag).map(([name, value]) => ` ${name}="${escape(value)}"`).join("");
// Functions, because "$&" in a replacement string has a meaning.
const page = (head: string, body: string) =>
  template.replace("<!--head-->", () => head).replace('<div id="app"></div>', () => `<div id="app">${body}</div>`);

for (const { path } of pages) {
  const router = makeRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const { matches } = router.state;
  const match = matches.at(-1);
  if (!match?.meta || match.status !== "success") throw new Error(`${path} has no head or didn't load`);
  const head = [
    ...match.meta.map((tag) =>
      tag && "title" in tag ? `<title data-page>${escape(tag.title)}</title>` : `<meta data-page${attributes(tag ?? {})} />`,
    ),
    ...(match.links ?? []).map((tag) => `<link data-page${attributes(tag ?? {})} />`),
    ...(match.headScripts ?? []).map((tag) => `<script data-page type="application/ld+json">${tag?.children}</script>`),
  ].join("\n    ");
  const body = renderToString(<RouterProvider router={router} />);
  if (!body.includes("<h1")) throw new Error(`${path} came out without its content`);
  write(path === "/" ? "index.html" : `${path}/index.html`, page(head, body));
}

// The console and the sign-in pages: nothing for a search engine to show.
write("app.html", page('<title>aiuth</title>\n    <meta name="robots" content="noindex" />', ""));

write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages
    .map(({ path, updated }) => `  <url><loc>${SITE_URL}${path}</loc><lastmod>${updated}</lastmod></url>`)
    .join("\n")}\n</urlset>\n`,
);
write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);

// For AI assistants: what this is, and where the text of each post is without the page around it.
for (const post of POSTS) cpSync(join(import.meta.dirname, "..", "content", "blog", `${post.slug}.md`), join(DIST, "blog", `${post.slug}.md`));
write(
  "llms.txt",
  `# aiuth\n\n> ${HOME.description}\n\n${FAQ.map(({ question, answer }) => `## ${question}\n\n${answer}`).join("\n\n")}\n\n## Providers\n\n${PROVIDER_IDS.map((id) => `- ${PROVIDERS[id].name}: ${PROVIDERS[id].account} account, ${statusOf(id).toLowerCase()}`).join("\n")}\n\n## Guides\n\n${POSTS.map((post) => `- [${post.title}](${SITE_URL}/blog/${post.slug}.md): ${post.description}`).join("\n")}\n\n## Links\n\n- [Source code and API reference](${GITHUB_URL})\n- [Terms](${SITE_URL}/terms)\n- [Privacy](${SITE_URL}/privacy)\n`,
);
rmSync(import.meta.dirname, { recursive: true });
console.log(`Wrote ${pages.length} pages, the sitemap, robots.txt and llms.txt.`);
process.exit(0);
