import { stripeClient } from "@better-auth/stripe/client";
import { lastLoginMethodClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { ENV } from "../env";

export const authClient = createAuthClient({
  baseURL: new URL("/api/auth", ENV.VITE_SERVER_URL).toString(),
  plugins: [lastLoginMethodClient(), stripeClient({ subscription: true })],
});
