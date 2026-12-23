import type { Session } from "@oauth/auth";
import type { Database } from "@oauth/db";

export type Context = {
  session: Session | null;
  db: Database;
};
