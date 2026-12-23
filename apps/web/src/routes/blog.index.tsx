// Structure: Hex "Blog" (RefCat, 2025-01-15): titles and one line each, dense, without pictures.
import { Link, createFileRoute } from "@tanstack/react-router";

import { Dots } from "@/components/dots";
import Footer from "@/components/footer";
import { POSTS, day } from "@/lib/blog";
import { ORGANIZATION, SITE_URL, pageHead } from "@/lib/site";

export const Route = createFileRoute("/blog/")({
  head: () =>
    pageHead({
      title: "Blog: letting people bring their own AI | aiuth",
      description: "Guides on AI sign-in, API keys, OpenAI-compatible APIs and running coding agents safely, from the makers of aiuth.",
      path: "/blog",
      data: [
        {
          "@type": "Blog",
          "@id": `${SITE_URL}/blog#blog`,
          name: "aiuth blog",
          url: `${SITE_URL}/blog`,
          publisher: ORGANIZATION,
          blogPost: POSTS.map((post) => ({
            "@type": "BlogPosting",
            headline: post.title,
            url: `${SITE_URL}/blog/${post.slug}`,
            datePublished: post.published,
          })),
        },
      ],
    }),
  component: Blog,
});

function Blog() {
  return (
    <>
      <main className="blog">
        <header className="blog-head">
          <h1>Let people bring their own AI.</h1>
          <p className="lead">How to add the sign-in, what the providers allow, and how to keep it safe.</p>
        </header>
        <ul className="blog-list">
          {POSTS.map((post) => (
            <li key={post.slug}>
              <Link to="/blog/$slug" params={{ slug: post.slug }}>
                <Dots seed={post.slug} />
                <div>
                  <h2>{post.title}</h2>
                  <p>{post.description}</p>
                </div>
                <span>
                  <time dateTime={post.published}>{day(post.published)}</time>
                  <br />
                  {post.minutes} min read
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
      <Footer />
    </>
  );
}
