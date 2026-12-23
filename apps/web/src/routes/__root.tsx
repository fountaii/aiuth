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
      <HeadContent />
      <Header />
      <Outlet />
      <Toaster theme="dark" richColors />
    </>
  );
}
