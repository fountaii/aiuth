import type { Context as ApiContext } from "@oauth/api/context";
import type { Context as ElysiaContext } from "elysia";

import { auth, billing, db, kit } from "./services";

export type CreateContextOptions = {
  context: ElysiaContext;
};

export async function createContext({ context }: CreateContextOptions): Promise<ApiContext> {
  const session = await auth.api.getSession({
    headers: context.request.headers,
  });
  return { billing, db, kit, session };
}

export type Context = Awaited<ReturnType<typeof createContext>>;
