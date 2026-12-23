// Describes what the code stores. Update it together with packages/db and packages/gateway.
import { Link, createFileRoute } from "@tanstack/react-router";

import Footer from "@/components/footer";
import { LEGAL } from "@/lib/legal";
import { pageHead } from "@/lib/site";

export const Route = createFileRoute("/privacy")({
  head: () =>
    pageHead({
      title: "Privacy Policy | aiuth",
      description: "What aiuth does with personal data, for developers who use the console and people who sign in to an app through it.",
      path: "/privacy",
    }),
  component: Privacy,
});

function Privacy() {
  const { operator, contactEmail, updated } = LEGAL;
  return (
    <>
      <main className="legal">
        <h1>Privacy Policy</h1>
        <p>Last updated {updated}</p>

        <p>
          This policy explains what {operator} (“aiuth”, “we”) does with personal data. It covers
          developers who use the console and people who sign in to an app through aiuth. The app you
          sign in to has its own policy for what it does with your data.
        </p>

        <h2>If you use the console</h2>
        <ul>
          <li>
            <strong>Account:</strong> your name, email and the identifier of the Claude or Codex
            account you sign in with. We delete the provider sign-in right after we read them, so we
            don’t keep access to your AI account.
          </li>
          <li>
            <strong>Sessions:</strong> IP address, browser and sign-in times, to keep you signed in
            and protect your account.
          </li>
          <li>
            <strong>Apps:</strong> names, redirect addresses and settings. We only store a hash of
            each client secret.
          </li>
          <li>
            <strong>Billing:</strong> your plan, its status and your Stripe customer number. Stripe
            handles your card, and we never receive its number.
          </li>
          <li>
            <strong>Use of the site:</strong> see “Analytics” below. In the console, your name, email
            and sign-up date go with it.
          </li>
        </ul>

        <h2>If you sign in to an app through aiuth</h2>
        <ul>
          <li>
            <strong>Profile:</strong> your name, username, email, provider user ID and plan. We share
            them with the app you approved.
          </li>
          <li>
            <strong>Provider sign-in:</strong> it stays in a container that belongs only to you and
            that app. The app and its developer don’t receive it. Some providers take an API key that
            you paste instead: it passes through aiuth to that container and is kept only there.
          </li>
          <li>
            <strong>Usage:</strong> how many requests and tokens the app used, and when it last used
            your account. The app’s developer can see this.
          </li>
          <li>
            <strong>Messages:</strong> what the app sends and the AI’s answers pass through aiuth to
            the provider. We don’t save them in our database or use them to train AI. Error logs can
            contain technical details of a failed request.
          </li>
        </ul>

        <h2>Why we use this data</h2>
        <p>
          To provide the sign-in and the API you asked for, to charge for paid plans, to prevent
          abuse and fix failures, and to meet legal duties. Where the law requires a legal basis,
          these are our contract with you, our legitimate interest in a safe service, and legal
          obligations. We don’t sell personal data or use it for advertising.
        </p>

        <h2>Who receives it</h2>
        <ul>
          <li>The app you sign in to, as described above.</li>
          <li>
            The provider you choose on the sign-in page, such as Anthropic or OpenAI. Its own privacy
            policy applies, and so does the law of the country it works from. Some tools, such as
            Goose, answer through another company, which the sign-in page names. aiuth is not
            affiliated with any of them.
          </li>
          <li>Stripe, if you buy a plan.</li>
          <li>Himetrica, which measures the use of aiuth.dev.</li>
          <li>The companies that host our servers, and authorities when the law requires it.</li>
        </ul>
        <p>These companies may process data in other countries.</p>

        <h2>Cookies and browser storage</h2>
        <ul>
          <li>Session and security cookies that the sign-in needs to work.</li>
          <li>
            A cookie that remembers for 30 days which button you last used in the console, and a note
            in your browser’s storage that does the same on apps’ sign-in pages. They only show the
            “Last used” label. You can clear both in your browser.
          </li>
        </ul>
        <p>We don’t use advertising cookies.</p>

        <h2>Analytics</h2>
        <p>
          On aiuth.dev we use Himetrica to learn which pages and buttons are useful. It receives the
          pages you open, how long you stay and how far you scroll, the site you came from, your
          screen size, the buttons you use, and technical data such as your IP address. It keeps a
          visitor number in your browser, in a cookie or in storage, for up to a year or until you
          clear it. It doesn’t run on the page where you sign in to someone else’s app, or on copies
          of aiuth that other people host.
        </p>

        <h2>How long we keep it</h2>
        <ul>
          <li>Unfinished sign-ins expire after 15 minutes.</li>
          <li>
            An app’s access ends 90 days after you last signed in. Your profile and container stay
            until you sign out of the app, or you, the app or we remove the connection. Then we
            delete the container and the provider sign-in in it. An API key keeps working at its
            provider until you delete it there.
          </li>
          <li>
            Console accounts stay until you ask us to delete them. We may keep billing records for as
            long as tax law requires.
          </li>
        </ul>

        <h2>Security</h2>
        <p>
          We store hashes of client secrets and access tokens, keep people’s containers apart and
          only let them reach the providers. No system is perfectly secure. If a breach affects you,
          we’ll tell you as the law requires.
        </p>

        <h2>Your rights</h2>
        <p>
          You can ask to see, correct, export or delete your data, or object to how we use it. Write
          to <a href={`mailto:${contactEmail}`}>{contactEmail}</a>. To remove an app’s access, sign out
          in the app, or write to us. Depending on where you live, you can also complain to your data
          protection authority, such as the ANPD in Brazil.
        </p>

        <h2>Children and changes</h2>
        <p>
          aiuth isn’t for people under 18. If we change this policy, we’ll update the date above and
          announce important changes before they apply. See also the{" "}
          <Link to="/terms">Terms of Use</Link>.
        </p>
      </main>
      <Footer />
    </>
  );
}
