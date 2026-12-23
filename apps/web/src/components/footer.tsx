import { Link } from "@tanstack/react-router";

export const Disclaimer = () => (
  <>
    aiuth is an independent product. It is not affiliated with, endorsed by or sponsored by Anthropic
    or OpenAI. Claude, Codex and ChatGPT are trademarks of their respective owners.
  </>
);

export default function Footer() {
  return (
    <footer className="foot">
      <p>
        <Disclaimer />
      </p>
      <nav aria-label="Legal">
        <Link to="/terms">Terms of Use</Link>
        <Link to="/privacy">Privacy Policy</Link>
      </nav>
    </footer>
  );
}
