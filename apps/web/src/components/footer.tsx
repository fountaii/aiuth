import { Link } from "@tanstack/react-router";

import { GITHUB_URL, LICENSE_URL } from "@/lib/site";

export const Disclaimer = () => (
  <>
    aiuth is an independent product. It is not affiliated with, endorsed by or sponsored by
    Anthropic, OpenAI or any other provider it signs in with. Their names and logos are trademarks of
    their respective owners.
  </>
);

export default function Footer() {
  return (
    <footer className="foot">
      <p>
        <Disclaimer />
      </p>
      <nav aria-label="Footer">
        <Link to="/blog">Blog</Link>
        <Link to="/terms">Terms of Use</Link>
        <Link to="/privacy">Privacy Policy</Link>
        <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer">
          MIT License
        </a>
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
          GitHub
        </a>
      </nav>
    </footer>
  );
}
