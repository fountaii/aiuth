import type { Session } from "@oauth/auth";
import type { Billing } from "@oauth/auth/billing";
import type { Database } from "@oauth/db";
import type { Kit } from "@oauth/gateway";

export type Context = {
  session: Session | null;
  billing: Billing;
  db: Database;
  kit: Kit;
};
