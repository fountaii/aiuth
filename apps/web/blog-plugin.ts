import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { Marked } from "marked";
import type { Plugin } from "vite";

const plain = (html: string) =>
  html.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();

/** Turns a post into { slug, title, description, published, updated, minutes, html, toc, faq }. */
export function readPost(file: string) {
  const [, head = "", body = ""] = readFileSync(file, "utf8").replaceAll("\r\n", "\n").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  const fields = Object.fromEntries(head.split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
  for (const name of ["title", "short", "description", "published", "updated", "order"])
    if (!fields[name]) throw new Error(`${file} needs "${name}"`);
  const toc: { id: string; text: string }[] = [];
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const text = plain(html);
        const id = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        if (depth === 2) toc.push({ id, text });
        return `<h${depth} id="${id}">${html}</h${depth}>\n`;
      },
      table(token) {
        const row = (cells: typeof token.header, tag: string) =>
          `<tr>${cells.map((cell) => `<${tag}>${this.parser.parseInline(cell.tokens)}</${tag}>`).join("")}</tr>`;
        return `<div class="scroll" tabindex="0"><table><thead>${row(token.header, "th")}</thead><tbody>${token.rows.map((cells) => row(cells, "td")).join("")}</tbody></table></div>\n`;
      },
    },
  });
  const html = marked.parse(body) as string;
  // Under "## Questions", each ### is a question and what follows is its answer.
  const questions = html.split(/<h2 id="questions">.*?<\/h2>/)[1]?.split("<h2")[0] ?? "";
  const faq = questions
    .split("<h3")
    .slice(1)
    .map((part) => {
      const [question = "", answer = ""] = part.slice(part.indexOf(">") + 1).split("</h3>");
      return { question: plain(question), answer: plain(answer).replace(/\s+/g, " ") };
    });
  const minutes = Math.max(1, Math.round(plain(html).split(/\s+/).length / 220));
  return { slug: basename(file, ".md"), ...(fields as Record<"title" | "short" | "description" | "published" | "updated" | "order", string>), minutes, html, toc, faq };
}

export const blog = (): Plugin => ({
  name: "blog",
  enforce: "pre",
  load(id) {
    if (id.endsWith(".md")) return `export default ${JSON.stringify(readPost(id))}`;
  },
});
