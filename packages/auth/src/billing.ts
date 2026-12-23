import type { Subscription } from "@better-auth/stripe";

import type { Auth } from "./index";
import { type Plan, PLANS } from "./plans";

export type BillingState = {
  plan: Plan;
  status: string | null;
  periodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  stripeSubscriptionId: string | null;
};

const FREE: BillingState = {
  plan: PLANS.free,
  status: null,
  periodEnd: null,
  cancelAtPeriodEnd: false,
  stripeSubscriptionId: null,
};

// A failed renewal keeps the plan while Stripe retries the card. Stripe then cancels it.
const PAID = ["active", "trialing", "past_due"];

/** Reads what the Stripe plugin saved. Without Stripe, everyone is on Free. */
export function createBilling(auth: Auth, enabled: boolean) {
  return {
    enabled,
    async get(userId: string): Promise<BillingState> {
      if (!enabled) return FREE;
      const { adapter } = await auth.$context;
      const list = await adapter.findMany<Subscription>({
        model: "subscription",
        where: [{ field: "referenceId", value: userId }],
      });
      const paid = list
        .filter((item) => PAID.includes(item.status) && (item.plan === "pro" || item.plan === "scale"))
        .sort((a, b) => PLANS[b.plan as "pro" | "scale"].price - PLANS[a.plan as "pro" | "scale"].price)[0];
      if (!paid) return FREE;
      return {
        plan: PLANS[paid.plan as "pro" | "scale"],
        status: paid.status,
        periodEnd: paid.periodEnd ?? null,
        cancelAtPeriodEnd: Boolean(paid.cancelAtPeriodEnd || paid.cancelAt),
        stripeSubscriptionId: paid.stripeSubscriptionId ?? null,
      };
    },
  };
}
export type Billing = ReturnType<typeof createBilling>;
