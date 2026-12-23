// Creates the two paid plans in Stripe. Safe to run again: it only adds what is missing.
import { createStripe } from "@oauth/auth";
import { PAID_PLANS } from "@oauth/auth/plans";

import { ENV } from "../src/env.server";

if (!ENV.STRIPE_SECRET_KEY) throw new Error("Set STRIPE_SECRET_KEY in apps/server/.env first.");
const stripe = createStripe(ENV.STRIPE_SECRET_KEY);

for (const plan of PAID_PLANS) {
  const lookupKey = plan.lookupKey as string;
  const amount = plan.price * 100;
  const [current] = (await stripe.prices.list({ lookup_keys: [lookupKey], active: true })).data;
  if (current?.unit_amount === amount) {
    console.log(`${plan.name}: already there (${current.id})`);
    continue;
  }
  const price = await stripe.prices.create({
    currency: "usd",
    unit_amount: amount,
    recurring: { interval: "month" },
    lookup_key: lookupKey,
    // After a price change, new customers get the new price and current ones keep theirs.
    transfer_lookup_key: true,
    ...(current
      ? { product: typeof current.product === "string" ? current.product : current.product.id }
      : { product_data: { name: `aiuth ${plan.name}` } }),
  });
  console.log(`${plan.name}: created ${price.id} at $${plan.price}/month`);
}
process.exit(0);
