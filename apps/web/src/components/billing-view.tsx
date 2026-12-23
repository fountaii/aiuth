// Structure: Juicebox "Plan and Billing" (RefCat, 2026-06-17): the current plan and its actions on
// top, one plain table underneath.
import { PLANS, PLAN_LIST, type PlanId } from "@oauth/auth/plans";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { CUSTOM_PLAN } from "@/lib/legal";
import { trpc } from "@/utils/trpc";

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long" });

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  return (
    <div>
      <p>
        <span>{label}</span>
        <strong>
          {used} of {limit}
        </strong>
      </p>
      <progress
        className={used >= limit ? "is-full" : ""}
        value={Math.min(used, limit)}
        max={limit}
        aria-label={label}
      />
    </div>
  );
}

export function BillingView() {
  const billing = useQuery(trpc.billing.get.queryOptions());
  const [busy, setBusy] = useState(false);
  if (!billing.data)
    return (
      <p className="cs-empty" role="status">
        {billing.isError ? "Billing couldn’t load. Try again." : "Loading your plan…"}
      </p>
    );

  const { data } = billing;
  const current = PLANS[data.plan];
  const here = `${location.origin}/dashboard?tab=billing`;

  const run = async (action: () => Promise<{ error: { message?: string } | null }>) => {
    setBusy(true);
    const { error } = await action();
    // When it works, the browser is already on its way to Stripe.
    if (!error) return;
    setBusy(false);
    toast.error(error.message ?? "Stripe didn’t answer. Try again.");
  };
  const manage = () => run(() => authClient.subscription.billingPortal({ returnUrl: here }));
  const choose = (plan: Exclude<PlanId, "free">) =>
    run(() =>
      authClient.subscription.upgrade({
        plan,
        successUrl: here,
        cancelUrl: here,
        returnUrl: here,
        // Without it, Stripe would add a second subscription next to the current one.
        ...(data.stripeSubscriptionId ? { subscriptionId: data.stripeSubscriptionId } : {}),
      }),
    );

  const pastDue = data.status === "past_due";
  const renewal = pastDue
    ? "Your last payment failed. Update your card to keep this plan."
    : data.periodEnd
      ? `${data.cancelAtPeriodEnd ? "Ends" : "Renews"} on ${date.format(new Date(data.periodEnd))}.`
      : current.summary;

  return (
    <div className="cs-stack-lg">
      <section className="cs-panel">
        <div className="cs-panel-head">
          <div>
            <h2>You’re on {current.name}</h2>
            <p className={pastDue ? "msg bad" : undefined}>{renewal}</p>
          </div>
          {data.stripeSubscriptionId && (
            <button type="button" className="cs-btn ghost" disabled={busy} onClick={() => void manage()}>
              Manage billing
            </button>
          )}
        </div>
        <div className="cs-usage">
          <Meter label="Apps" used={data.usage.apps} limit={current.apps} />
          <Meter label="Connected users" used={data.usage.users} limit={current.users} />
        </div>
        {(data.usage.apps > current.apps || data.usage.users > current.users) && (
          <p className="cs-note is-bad">
            You’re over this plan’s limits. Your oldest apps and users keep working, and the rest are
            paused until you upgrade or remove some.
          </p>
        )}
      </section>

      <section className="cs-panel">
        <div className="cs-panel-head">
          <div>
            <h2>Plans</h2>
            <p>Billed monthly in US dollars. Cancel any time.</p>
          </div>
        </div>
        <div className="cs-table-wrap">
          <table className="cs-table cs-plans">
            <thead>
              <tr>
                <th>Plan</th>
                <th className="num">Apps</th>
                <th className="num">Connected users</th>
                <th className="num">Per month</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {PLAN_LIST.map((plan) => (
                <tr key={plan.id}>
                  <td>
                    <strong className="cs-cell-main">{plan.name}</strong>
                    <span className="cs-cell-sub">{plan.summary}</span>
                  </td>
                  <td className="num" data-label="Apps">{plan.apps}</td>
                  <td className="num" data-label="Connected users">{plan.users}</td>
                  <td className="num" data-label="Per month">${plan.price}</td>
                  <td className="num">
                    {plan.id === current.id ? (
                      <span className="cs-badge">Current plan</span>
                    ) : plan.id === "free" ? null : (
                      <button
                        type="button"
                        className={`cs-btn sm ${plan.price > current.price ? "primary" : "ghost"}`}
                        disabled={busy || !data.enabled}
                        onClick={() => void (pastDue ? manage() : choose(plan.id as "pro" | "scale"))}
                      >
                        {plan.price > current.price ? "Upgrade" : "Switch"} to {plan.name}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              <tr>
                <td>
                  <strong className="cs-cell-main">{CUSTOM_PLAN.name}</strong>
                  <span className="cs-cell-sub">{CUSTOM_PLAN.summary}</span>
                </td>
                <td className="num" data-label="Apps">Custom</td>
                <td className="num" data-label="Connected users">Custom</td>
                <td className="num" data-label="Per month">Let’s talk</td>
                <td className="num">
                  <a className="cs-btn sm ghost" href={CUSTOM_PLAN.href} data-track="choose_plan" data-plan="custom">
                    Email us
                  </a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        {!data.enabled && (
          <p className="cs-note" style={{ paddingTop: 14 }}>
            Paid plans aren’t open on this server yet.
          </p>
        )}
      </section>
    </div>
  );
}
