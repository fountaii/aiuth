export const GITHUB_URL = "https://github.com/fountaii/aiuth";
export const LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`;
export const PROVIDERS_DOCS_URL = `${GITHUB_URL}#providers`;

/** The address in canonical links, the sitemap and previews, also when the build runs elsewhere. */
export const SITE_URL = "https://aiuth.dev";

type Page = {
  title: string;
  description: string;
  path: string;
  /** In public/og, 1200×630. `bun run og` draws them. */
  image?: string;
  article?: { published: string; updated: string };
  /** What the page says, as schema.org data. Only things that are visible on it. */
  data?: Record<string, unknown>[];
};

/** Everything that search engines, chats and link previews read about a public page. */
export function pageHead({ title, description, path, image = "default", article, data = [] }: Page) {
  const url = SITE_URL + path;
  const picture = `${SITE_URL}/og/${image}.png`;
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "aiuth" },
      { property: "og:type", content: article ? "article" : "website" },
      { property: "og:url", content: url },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:image", content: picture },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: title },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: picture },
      ...(article
        ? [
            { property: "article:published_time", content: article.published },
            { property: "article:modified_time", content: article.updated },
          ]
        : []),
    ],
    links: [{ rel: "canonical", href: url }],
    scripts: data.map((item) => ({
      type: "application/ld+json",
      children: JSON.stringify({ "@context": "https://schema.org", ...item }).replaceAll("<", "\\u003c"),
    })),
  };
}

export const ORGANIZATION = {
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: "aiuth",
  url: SITE_URL,
  logo: `${SITE_URL}/icon-512.png`,
  sameAs: [GITHUB_URL],
};

export const faqData = (list: { question: string; answer: string }[]) => ({
  "@type": "FAQPage",
  mainEntity: list.map(({ question, answer }) => ({
    "@type": "Question",
    name: question,
    acceptedAnswer: { "@type": "Answer", text: answer },
  })),
});
