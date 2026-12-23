/**
 * Plain data, so the website can import it too.
 *
 * A signed-in user is one container: up to 1 GB of memory while it answers, and only disk space
 * once it has been idle for 10 minutes. With about 10% of users active at once, Pro needs room for
 * 5 running containers and Scale for 30, which is what the prices are based on.
 */
export type PlanId = "free" | "pro" | "scale";

export type Plan = {
  id: PlanId;
  name: string;
  /** US dollars per month. */
  price: number;
  apps: number;
  /** People connected at the same time, across all of the owner's apps. */
  users: number;
  summary: string;
  /** Finds the price in Stripe. `bun run stripe:setup` creates it. */
  lookupKey?: string;
};

export const PLANS: Record<PlanId, Plan> = {
  free: { id: "free", name: "Free", price: 0, apps: 1, users: 5, summary: "Build and test your integration." },
  pro: {
    id: "pro",
    name: "Pro",
    price: 19,
    apps: 5,
    users: 50,
    summary: "Launch to your first users.",
    lookupKey: "aiuth_pro_monthly",
  },
  scale: {
    id: "scale",
    name: "Scale",
    price: 79,
    apps: 20,
    users: 300,
    summary: "Grow without rebuilding your login.",
    lookupKey: "aiuth_scale_monthly",
  },
};

export const PLAN_LIST = [PLANS.free, PLANS.pro, PLANS.scale];
export const PAID_PLANS = [PLANS.pro, PLANS.scale];
