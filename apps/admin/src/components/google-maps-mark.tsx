/** Google asks for its name, exactly like this, in the same box as anything that came from it. The words are never translated or restyled. */
export function GoogleMapsMark({ providers = [] }: { providers?: string[] }) {
  return (
    <p className="google-maps-mark">
      <span translate="no">Google Maps</span>{providers.length > 0 ? <span>, {providers.join(', ')}</span> : null}
    </p>
  );
}
