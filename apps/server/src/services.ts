import { createAuth } from "@oauth/auth";
import { createDb } from "@oauth/db";

import { ENV } from "./env.server";

export const db = await createDb(ENV);
export const auth = createAuth(ENV, db);
