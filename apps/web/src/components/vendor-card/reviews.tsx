'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { replyToReview, softMarks, tagLabel, type VendorReview } from '../../lib/app/vendor-cards';
import { Stars } from '../app/stars';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });

/** Ratings from real bookings. `onReplied` is given only on the vendor's own page, and adds one answer to each. */
export function ReviewList({ reviews, onReplied }: { reviews: readonly VendorReview[]; onReplied?: () => void }) {
  if (reviews.length === 0) return <p className="rounded-2xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">No ratings yet. Only buyers with a finished job can rate a vendor.</p>;
  return (
    <ul className="divide-y divide-border/60">
      {reviews.map((r) => (
        <li key={r.id} className="space-y-1.5 py-4 first:pt-0">
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"><Stars tenths={r.rating * 10} /> {r.by} · {day(r.at)}{r.edited ? ' · changed later' : ''}{onReplied ? null : <span className="rounded-full bg-success/15 px-2 py-0.5 font-semibold text-foreground">Verified buyer</span>}</p>
          {r.tags.length ? <p className="text-xs font-semibold text-foreground">{r.tags.map(tagLabel).filter(Boolean).join(' · ')}</p> : null}
          {r.comment ? <p className="whitespace-pre-line break-words text-sm text-foreground">{softMarks(r.comment)}</p> : null}
          {r.reply ? <p className="rounded-2xl bg-card-muted p-3 text-sm text-foreground"><span className="font-bold">{onReplied ? 'You' : 'The vendor'} replied: </span>{softMarks(r.reply)}</p> : onReplied ? <Reply id={r.id} onReplied={onReplied} /> : null}
        </li>
      ))}
    </ul>
  );
}

function Reply({ id, onReplied }: { id: string; onReplied: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <Button type="button" variant="secondary" onClick={() => setOpen(true)}>Reply publicly</Button>;
  const send = async () => {
    setBusy(true);
    const res = await replyToReview(id, text.trim());
    setBusy(false);
    if (res.ok) onReplied();
    else setError(res.error);
  };
  return (
    <div className="space-y-2">
      <label className="block text-sm font-bold text-foreground">
        Your public reply
        <textarea rows={2} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-2xl border border-border bg-card p-3 text-base font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
      </label>
      <p className="text-xs text-muted-foreground">Everyone can read it, and you can reply once. Phone numbers and links are hidden.</p>
      {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="button" loading={busy} disabled={text.trim().length < 2} onClick={() => void send()}>Post reply</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}
