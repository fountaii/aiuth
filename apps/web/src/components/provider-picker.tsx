// Structure: Better Stack "What integrations do you want to use?" (RefCat, 2025-07-30): three
// columns of logo tiles, all visible at once. The ones already in use come first.
import { ProviderLogo } from "@/components/provider-button";
import { PROVIDERS, PROVIDER_IDS, type ProviderId, statusOf } from "@/lib/providers";
import { PROVIDERS_DOCS_URL } from "@/lib/site";

export function ProviderPicker(props: {
  available: ProviderId[];
  selected: ProviderId[];
  onChange: (next: ProviderId[]) => void;
}) {
  const { available, selected, onChange } = props;
  const missing = PROVIDER_IDS.length - available.length;
  const toggle = (id: ProviderId) => {
    const next = available.filter((item) => (item === id) !== selected.includes(item));
    // An app without providers couldn't sign anyone in.
    if (next.length > 0) onChange(next);
  };
  return (
    <fieldset className="cs-field">
      <legend>Providers people can choose</legend>
      <div className="cs-picks">
        {available.map((id) => {
          const { name, account } = PROVIDERS[id];
          const status = statusOf(id);
          return (
            <label className="cs-pick" key={id}>
              <input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} />
              <ProviderLogo id={id} size={22} />
              <span>
                <strong>{name}</strong>
                <small>{status === "Available" ? `${account} account` : status}</small>
              </span>
            </label>
          );
        })}
      </div>
      {missing > 0 && (
        <small>
          {missing} more can be turned on by whoever runs this server.{" "}
          <a href={PROVIDERS_DOCS_URL} target="_blank" rel="noopener noreferrer">
            See how
          </a>
        </small>
      )}
    </fieldset>
  );
}
