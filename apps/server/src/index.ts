import { cors } from "@elysiajs/cors";
import { appRouter } from "@oauth/api/routers/index";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { Elysia } from "elysia";

import { createContext } from "./context";
import { ENV } from "./env.server";
import { kitRoutes } from "./kit-routes";
import { auth, PORT } from "./services";

new Elysia({ serve: { idleTimeout: 255 } })
  .use(
    cors({
      origin: ENV.CORS_ORIGIN,
      methods: ["GET", "POST", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      credentials: true,
    }),
  )
  .all("/api/auth/*", async (context) => {
    const { request, status } = context;
    if (["POST", "GET"].includes(request.method)) {
      return auth.handler(request);
    }
    return status(405);
  })
  .use(kitRoutes)
  .all("/trpc/*", async (context) => {
    // Cookies are SameSite=None, so writes must come from our own pages.
    if (context.request.method !== "GET" && context.request.headers.get("origin") !== new URL(ENV.CORS_ORIGIN).origin) {
      return context.status(403);
    }
    const res = await fetchRequestHandler({
      endpoint: "/trpc",
      router: appRouter,
      req: context.request,
      createContext: () => createContext({ context }),
    });
    return res;
  })
  .get("/", () => "OK")
  .listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
  });
