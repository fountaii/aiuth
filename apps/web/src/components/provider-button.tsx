import { PROVIDERS, type ProviderId } from "@/lib/providers";

// The marks come from Lobe Icons (MIT). They belong to their owners and only name the service that
// each button signs in with. These seven aren't in that set, so they show the first letter.
const NO_MARK: ProviderId[] = ["droid", "auggie", "crush", "llm", "aider", "continue", "plandex"];

export function ProviderLogo({ id, size = 22 }: { id: ProviderId; size?: number }) {
  if (NO_MARK.includes(id))
    return (
      <span className="mark is-letter" style={{ width: size, height: size, fontSize: size * 0.58 }} aria-hidden="true">
        {PROVIDERS[id].name[0]}
      </span>
    );
  return (
    <span
      className={`mark is-${id}`}
      style={{ width: size, height: size, maskImage: `url(/providers/${id}.svg)` }}
      aria-hidden="true"
    />
  );
}

export function ProviderButton(props: {
  id: ProviderId;
  lastUsed?: boolean;
  /** Replaces "Last used" when there is something more useful to say. */
  tag?: string;
  /** Only the name, for a page with many of them. */
  short?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const { id, lastUsed, tag, short, busy, disabled, onClick } = props;
  const { name } = PROVIDERS[id];
  const note = tag ?? (lastUsed ? "Last used" : undefined);
  return (
    <button
      type="button"
      className={`provider is-${id} ${short ? "is-short" : ""}`}
      disabled={disabled || busy}
      aria-label={short ? `Sign in with ${name}${note ? `, ${note.toLowerCase()}` : ""}` : undefined}
      onClick={onClick}
    >
      <ProviderLogo id={id} />
      <span className="provider-name">
        {busy ? `Opening ${name}…` : short ? name : `Sign in with ${name}`}
      </span>
      {note && !short && <span className="provider-tag">{note}</span>}
    </button>
  );
}
