// Structure: Wave "Freelance hub article detail" (RefCat, 2023-09-21): contents on the left, one
// reading column beside them.
import { Link, createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import type { MouseEvent } from "react";

import { Dots } from "@/components/dots";
import Footer from "@/components/footer";
import { POSTS, day } from "@/lib/blog";
import { ORGANIZATION, SITE_URL, faqData, pageHead } from "@/lib/site";

const find = (slug: string) => POSTS.find((post) => post.slug === slug);

export const Route = createFileRoute("/blog/$slug")({
  beforeLoad: ({ params }) => {
    if (!find(params.slug)) throw notFound();
  },
  head: ({ params }) => {
    const post = find(params.slug);
    if (!post) return {};
    const path = `/blog/${post.slug}`;
    return pageHead({
      title: `${post.title} | aiuth`,
      description: post.description,
      path,
      image: post.slug,
      article: post,
      data: [
        {
          "@type": "BlogPosting",
          headline: post.title,
          description: post.description,
          image: `${SITE_URL}/og/${post.slug}.png`,
          datePublished: post.published,
          dateModified: post.updated,
          author: ORGANIZATION,
          publisher: ORGANIZATION,
          mainEntityOfPage: SITE_URL + path,
          inLanguage: "en",
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Blog", item: `${SITE_URL}/blog` },
            { "@type": "ListItem", position: 2, name: post.short, item: SITE_URL + path },
          ],
        },
        ...(post.faq.length ? [faqData(post.faq)] : []),
      ],
    });
  },
  component: Article,
});

function Article() {
  const { slug } = Route.useParams();
  const router = useRouter();
  const post = find(slug);
  if (!post) return null;
  const at = POSTS.indexOf(post);
  const next = [1, 2].map((step) => POSTS[(at + step) % POSTS.length]).filter((item) => item !== undefined);

  // The text is plain HTML, so its links to this site would load the page again.
  const follow = (event: MouseEvent) => {
    const href = (event.target as Element).closest("a")?.getAttribute("href");
    if (!href?.startsWith("/") || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void router.navigate({ href });
  };

  return (
    <>
      <main className="post">
        <header>
          <Link to="/blog" className="link">
            Blog
          </Link>
          <h1>{post.title}</h1>
          <p className="msg">
            By aiuth. Updated <time dateTime={post.updated}>{day(post.updated)}</time>, {post.minutes} min read.
          </p>
        </header>
        <nav className="post-toc" aria-label="On this page">
          <Dots seed={post.slug} />
          <ul>
            {post.toc.map(({ id, text }) => (
              <li key={id}>
                <a href={`#${id}`}>{text}</a>
              </li>
            ))}
          </ul>
        </nav>
        <article onClick={follow} dangerouslySetInnerHTML={{ __html: post.html }} />
        <aside className="post-end">
          <h2>Put the button in your app.</h2>
          <p>Free for your first users, or on your own server.</p>
          <Link to="/dashboard" className="btn" data-track="open_console" data-place={`blog/${slug}`}>
            Open the console
          </Link>
        </aside>
        <nav className="post-next" aria-label="Read next">
          {next.map((item) => (
            <Link key={item.slug} to="/blog/$slug" params={{ slug: item.slug }}>
              <strong>{item.title}</strong>
              <span>{item.description}</span>
            </Link>
          ))}
        </nav>
      </main>
      <Footer />
    </>
  );
}
