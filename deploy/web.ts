// Serves the built website.
const root = "/app/apps/web/dist";
const index = Bun.file(`${root}/index.html`);

Bun.serve({
  port: 3001,
  async fetch(request) {
    // URL already resolves "..", and the path isn't decoded, so it can't leave the folder.
    const { pathname } = new URL(request.url);
    const file = Bun.file(root + pathname);
    if (pathname !== "/" && (await file.exists()))
      return new Response(file, {
        headers: pathname.startsWith("/assets/") ? { "cache-control": "public, max-age=31536000, immutable" } : {},
      });
    if (pathname.startsWith("/assets/")) return new Response("Not found", { status: 404 });
    return new Response(index, {
      // The consent page must not be framed by another site.
      headers: { "content-security-policy": "frame-ancestors 'none'", "cache-control": "no-cache" },
    });
  },
});
