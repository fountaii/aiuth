import { PAID_PLANS, PLANS } from "@oauth/auth/plans";
import { Link, createFileRoute } from "@tanstack/react-router";

import Footer from "@/components/footer";
import { LEGAL } from "@/lib/legal";
import { pageHead } from "@/lib/site";

export const Route = createFileRoute("/terms")({
  head: () =>
    pageHead({
      title: "Terms of Use | aiuth",
      description: "The terms for using aiuth, as a developer or as a person who signs in to an app with an AI account.",
      path: "/terms",
    }),
  component: Terms,
});

function Terms() {
  const { operator, contactEmail, updated } = LEGAL;
  return (
    <>
      <main className="legal">
        <h1>Terms of Use</h1>
        <p>Last updated {updated}</p>

        <p>
          These terms are an agreement between you and {operator} (“aiuth”, “we”). They apply to
          developers who use the console and API, and to people who sign in to an app through aiuth.
          By using aiuth you accept them. If you use it for a company, you confirm that you may
          accept them for that company.
        </p>

        <h2>1. What aiuth does</h2>
        <p>
          aiuth lets an app offer sign-in with a person’s own AI account, such as Claude or Codex, and
          send requests to that account with their approval. The provider’s own software runs in
          a container for each person and app. Providers marked “preview” may not work fully, and
          the ones marked “retired” no longer get updates from their makers.
        </p>

        <h2>2. No affiliation with the providers</h2>
        <p>
          aiuth is an independent product. It is not affiliated with, endorsed by, sponsored by or
          certified by Anthropic, OpenAI or any other provider. The providers’ names and logos are
          trademarks of their respective owners. We use them only to name the service each button
          signs in with.
        </p>

        <h2>3. The providers’ own terms</h2>
        <p>
          Your AI account is governed by your agreement with its provider, and each one has different
          rules. Providers may restrict or prohibit using a subscription account through third-party apps, and they may limit,
          suspend or close accounts. Check that your use is allowed before you connect an account or
          offer the button to others. We can’t give you permission on a provider’s behalf.
        </p>
        <p>
          Requests that an app sends use your account’s limits, and any charges from the provider
          are yours. A provider can change or block access at any time, and part or all of aiuth may
          then stop working.
        </p>

        <h2>4. If you are a developer</h2>
        <ul>
          <li>Keep your client secret on your server, and replace it if it may have leaked.</li>
          <li>Tell people clearly what your app does with their AI account, and only do that.</li>
          <li>Have your own privacy policy, and follow the privacy laws that apply to you.</li>
          <li>Delete the connection when a person asks you to.</li>
          <li>You are responsible for what your app sends and for how it uses the answers.</li>
        </ul>

        <h2>5. What isn’t allowed</h2>
        <ul>
          <li>Breaking the law or a provider’s terms and usage policies.</li>
          <li>Connecting an account that isn’t yours, or pooling, sharing or reselling accounts.</li>
          <li>Misleading people about who you are or what they are approving.</li>
          <li>Getting around usage limits, plan limits or security controls.</li>
          <li>Attacking, overloading or trying to leave the containers.</li>
        </ul>

        <h2>6. Plans and payment</h2>
        <p>
          Free includes {PLANS.free.apps} app and {PLANS.free.users} connected users.{" "}
          {PAID_PLANS.map(
            (plan) =>
              `${plan.name} costs US$${plan.price} per month and includes ${plan.apps} apps and ${plan.users} connected users. `,
          )}
          Taxes may be added. A connected user is one person signed in to one app.
        </p>
        <p>
          Paid plans renew every month until you cancel. Stripe processes the payments. You can
          cancel at any time in Billing, and the plan stays active until the end of the paid period.
          We don’t refund partial months, except where the law requires it. If you have a legal right
          to withdraw from the purchase, these terms don’t limit it.
        </p>
        <p>
          If you go over the limits after moving to a smaller plan, your oldest apps and users keep
          working and the rest are paused. We’ll announce a price increase at least 30 days before it
          applies to you.
        </p>

        <h2>7. Ending the agreement</h2>
        <p>
          You can stop using aiuth at any time and ask us to delete your account. We may suspend or
          close an account that breaks these terms, puts others at risk or doesn’t pay. When we can,
          we’ll warn you first.
        </p>

        <h2>8. No warranty</h2>
        <p>
          aiuth is provided “as is” and “as available”. We don’t promise that it will always work,
          that a provider will keep allowing access, or that AI answers are correct. Check important
          answers before you rely on them.
        </p>

        <h2>9. Limit of liability</h2>
        <p>
          As far as the law allows, we aren’t liable for indirect damage, lost profit, lost data or
          what a provider does with your account. Our total liability is limited to what you paid us
          in the 12 months before the event, or US$50 if that is more. Nothing here limits liability
          or consumer rights that the law doesn’t let us limit.
        </p>

        <h2>10. Changes and contact</h2>
        <p>
          We may update these terms. We’ll change the date above and announce important changes
          before they apply. The laws of the place where {operator} is established apply, and
          consumers keep the protection of the laws where they live.
        </p>
        <p>
          Questions: <a href={`mailto:${contactEmail}`}>{contactEmail}</a>. See also the{" "}
          <Link to="/privacy">Privacy Policy</Link>.
        </p>
      </main>
      <Footer />
    </>
  );
}
