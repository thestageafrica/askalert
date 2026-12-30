'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { askPlaces, checkSchema, mapsLink, placesUsageSchema } from '../../lib/places';
import { GoogleMapsMark } from '../google-maps-mark';
import { useSupplyRead } from '../supply/parts';

const SAYS = { matches: 'The phone on the listing matches.', does_not_match: 'The phone on the listing does not match.', not_found: 'There is no phone to compare.' };

/** Compares the vendor's phone with the Google listing they picked. The answer is shown once and not kept. */
export function ListingCheck({ vendorId }: { vendorId: string }) {
  const usage = useSupplyRead(placesUsageSchema, 'admin_places_usage');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ data: (typeof checkSchema)['_output'] | null; error: string | null } | null>(null);
  if (!usage || typeof usage === 'string' || !usage.switches.places_check_enabled) return null;
  const check = async () => {
    setBusy(true);
    setResult(await askPlaces(checkSchema, { action: 'check', vendor: vendorId }));
    setBusy(false);
  };
  return (
    <section className="space-y-3 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold">Google listing</h2>
      <p className="text-sm text-muted-foreground">One more hint for your decision. It is not an approval, and the answer is not saved.</p>
      <Button type="button" variant="secondary" loading={busy} onClick={() => void check()}>Check Google listing</Button>
      <div role="status">
        {result?.error ? <p className="text-sm font-semibold">{result.error}</p> : null}
        {result?.data ? (
          <div className="space-y-2 rounded-2xl border border-border p-4">
            <p className="text-sm font-semibold">{SAYS[result.data.result]}</p>
            {result.data.place ? <Button variant="ghost" href={mapsLink(result.data.place)} target="_blank" rel="noopener noreferrer">Open in Google Maps</Button> : null}
            <GoogleMapsMark providers={result.data.providers} />
          </div>
        ) : null}
      </div>
    </section>
  );
}
