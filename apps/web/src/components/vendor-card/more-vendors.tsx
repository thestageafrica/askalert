'use client';

import { useState } from 'react';
import { Button, Sheet, cn } from '@askalert/ui';
import { firstWord, openRequest } from '../../lib/app/ask-vendor';
import { shortDate } from '../../lib/app/list-cards';
import type { DirectState } from '../../lib/app/vendor-cards';

/** On a request that went to one vendor only: open it to others, now or later. */
export function MoreVendors({ requestId, direct, onOpened }: { requestId: string; direct: DirectState; onOpened: (openedAt: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nobody, setNobody] = useState(false);
  const name = firstWord(direct.name);
  if (direct.opened_at) {
    return (
      <section aria-label="Sent to more vendors" className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
        <p className="text-sm font-bold text-foreground">Sent to more vendors on {shortDate(direct.opened_at)}</p>
        <p className="mt-1 text-sm text-muted-foreground">{nobody ? `No other vendor fits yet. Our team will look, and ${name} stays on it.` : `${name} stays on it. All quotes show together below.`}</p>
      </section>
    );
  }
  const news = direct.state === 'late' ? `${name} has not replied yet.` : direct.state === 'declined' ? `${name} cannot take this one.` : null;
  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await openRequest(requestId);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setAsking(false);
    setNobody(res.matched === 0);
    onOpened(res.openedAt);
  };
  return (
    <section aria-label="Want more choice?" className={cn('rounded-[1.5rem] border p-4 shadow-sm', news ? 'border-orange-500 bg-orange-500/10' : 'border-border/70 bg-card-muted')}>
      {news ? <p role="status" className="mb-1 text-sm font-bold text-orange-text">{news}</p> : null}
      <p className="text-base font-extrabold text-foreground">Want more choice?</p>
      <p className="mt-1 text-sm text-muted-foreground">Only {name} can see this request. You can open it to other vendors at any time, and {name} stays on it.</p>
      <Button type="button" variant={news ? 'primary' : 'secondary'} className="mt-3 min-h-11 w-full" onClick={() => setAsking(true)}>Send to more vendors</Button>
      <Sheet open={asking} onOpenChange={setAsking} title="Send to more vendors?">
        <div className="space-y-4">
          <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
            <li>We look for other vendors who do this in your area.</li>
            <li>{name} stays on it.</li>
            <li>It does not use another of your requests.</li>
            <li>You cannot take it back to {name} only.</li>
          </ul>
          {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => setAsking(false)}>Not now</Button>
            <Button type="button" className="min-h-11" loading={busy} onClick={() => void send()}>Send it</Button>
          </div>
        </div>
      </Sheet>
    </section>
  );
}
