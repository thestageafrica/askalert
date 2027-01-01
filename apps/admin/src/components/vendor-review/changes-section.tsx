'use client';

import { useCallback, useEffect, useState } from 'react';
import { countOf } from '@askalert/core';
import { Button } from '@askalert/ui';
import { CHANGE_WORDS, loadVendorChanges, reviewVendorChange, type VendorChange } from '../../lib/vendor-desk';
import { formatWhen } from '../../lib/vendor-review';
import { StatusBadge } from '../admin-ui';
import { Gate } from '../gate';

/** One change: what it was, what it is now, and who looked at it. */
export function ChangeRow({ change, busy, onReviewed }: { change: VendorChange; busy: boolean; onReviewed: () => void }) {
  return (
    <li className="space-y-2 border-b border-border/50 py-3 last:border-0">
      <p className="text-sm font-bold">{CHANGE_WORDS[change.field]} <span className="font-normal text-muted-foreground">{formatWhen(change.last_at)}</span></p>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-muted-foreground">Before</dt><dd className="break-words">{change.old || 'Not given'}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Now</dt><dd className="break-words font-semibold">{change.new || 'Removed'}</dd></div>
      </dl>
      {change.reviewed_at ? <p className="text-xs text-muted-foreground">Reviewed by {change.reviewed_by || 'a former staff member'}, {formatWhen(change.reviewed_at)}</p> : (
        <Gate rpc="admin_review_vendor_change"><Button type="button" variant="secondary" className="min-h-11" loading={busy} onClick={onReviewed}>Reviewed</Button></Gate>
      )}
    </li>
  );
}

/** Names, addresses and the RC number that an approved vendor changed. The new value is live already. */
export function ChangesSection({ vendorId, onReviewed }: { vendorId: string; onReviewed: () => void }) {
  const [changes, setChanges] = useState<VendorChange[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const list = await loadVendorChanges(vendorId);
    if (list) setChanges(list);
    else setError('The changes after approval could not be loaded.');
  }, [vendorId]);
  useEffect(() => { void load(); }, [load]);

  const review = async (change: VendorChange) => {
    setBusy(change.id);
    setError(await reviewVendorChange(change));
    setBusy(null);
    await load();
    onReviewed();
  };
  if (!error && !changes?.length) return null;
  const open = changes?.filter((c) => !c.reviewed_at).length ?? 0;
  return (
    <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold">Changed after approval</h2>
        {open ? <StatusBadge tone="warning">{countOf(open, 'change')} to look at</StatusBadge> : null}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">The new details are live already.</p>
      {error ? <p role="alert" className="mt-2 text-sm font-semibold text-danger">{error}</p> : null}
      <ul className="mt-2">{changes?.map((c) => <ChangeRow key={c.id} change={c} busy={busy === c.id} onReviewed={() => void review(c)} />)}</ul>
    </section>
  );
}
