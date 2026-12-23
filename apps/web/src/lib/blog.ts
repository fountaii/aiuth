import type { readPost } from "../../blog-plugin";

export type Post = ReturnType<typeof readPost>;

export const POSTS = Object.values(
  import.meta.glob<Post>("../../content/blog/*.md", { eager: true, import: "default" }),
).sort((a, b) => b.published.localeCompare(a.published) || Number(a.order) - Number(b.order));

export const day = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
