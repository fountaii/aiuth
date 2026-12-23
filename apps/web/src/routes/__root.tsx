import { Toaster } from "@oauth/ui/components/sonner";
import type { QueryClient } from "@tanstack/react-query";
import { HeadContent, Outlet, createRootRouteWithContext } from "@tanstack/react-router";

import Header from "@/components/header";
import type { trpc } from "@/utils/trpc";

import "../index.css";

export interface RouterAppContext {
  trpc: typeof trpc;
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  head: () => ({ meta: [{ title: "aiuth" }] }),
  component: RootComponent,
  notFoundComponent: () => (
    <main className="solo">
      <div>
        <h1>This page doesn’t exist.</h1>
      </div>
    </main>
  ),
});

function RootComponent() {
  return (
    <>
      {/* In the build, src/prerender.tsx writes these tags. */}
      {!import.meta.env.SSR && <HeadContent />}
      <Header />
      <Outlet />
      <Toaster theme="dark" richColors />
    </>
  );
}
