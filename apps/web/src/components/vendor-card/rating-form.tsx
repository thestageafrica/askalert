'use client';

import { useEffect, useId, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { REVIEW_TAGS, editRating, loadOwnReview, sendRating, tagLabel, type OwnReview } from '../../lib/app/vendor-cards';
import { longDate } from '../../lib/app/support-remote';
import { Stars } from '../app/stars';

const WORDS = ['', 'Poor', 'Not great', 'Okay', 'Good', 'Excellent'];

/** Stars, a few quick words and an optional note. Nothing is chosen for the buyer: they pick the stars first. */
export function RatingForm({ target, saved, onSaved, onCancel }: {
  target: { bookingId?: string; inspectionBookingId?: string };
  saved?: OwnReview;
  onSaved: () => void | Promise<void>;
  onCancel?: () => void;
}) {
  const id = useId();
  const [rating, setRating] = useState(saved?.rating ?? 0);
  const [tags, setTags] = useState<string[]>(saved?.tags ?? []);
  const [comment, setComment] = useState(saved?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offered = REVIEW_TAGS.filter((t) => rating === 0 || (rating >= 4 ? t.good : rating === 3 || !t.good) || tags.includes(t.value));

  const send = async () => {
    setBusy(true);
    setError(null);
    const input = { rating, comment: comment.trim(), tags };
    const res = saved ? await editRating(saved.id, input) : await sendRating(target, input);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    await onSaved();
  };

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <fieldset>
        <legend className="text-sm font-bold text-foreground">How was the job?</legend>
        <div className="flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className={cn('flex size-11 cursor-pointer items-center justify-center rounded-full text-3xl leading-none focus-within:ring-2 focus-within:ring-orange-500', n <= rating ? 'text-orange-text' : 'text-muted-foreground')}>
              <input type="radio" name={`${id}-stars`} className="sr-only" value={n} checked={rating === n} onChange={() => setRating(n)} aria-label={`${n} out of 5, ${WORDS[n]}`} />
              <span aria-hidden>{n <= rating ? '★' : '☆'}</span>
            </label>
          ))}
          <span className="ml-2 text-sm font-semibold text-foreground" aria-hidden>{WORDS[rating]}</span>
        </div>
      </fieldset>
      {rating > 0 ? (
        <>
          <fieldset>
            <legend className="text-sm font-bold text-foreground">What stood out? (optional)</legend>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {offered.map((t) => {
                const on = tags.includes(t.value);
                return (
                  <button key={t.value} type="button" aria-pressed={on} disabled={!on && tags.length >= 5} onClick={() => setTags(on ? tags.filter((v) => v !== t.value) : [...tags, t.value])}
                    className={cn('min-h-11 rounded-full border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 disabled:opacity-50', on ? 'border-orange-500 bg-orange-500/15 text-foreground' : 'border-border text-foreground')}>
                    {t.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <label className="block text-sm font-bold text-foreground">
            Tell other buyers about it (optional)
            <textarea rows={3} maxLength={600} value={comment} onChange={(e) => setComment(e.target.value)}
              className="mt-1 w-full rounded-2xl border border-border bg-card p-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
          </label>
          <p className="text-xs text-muted-foreground">Everyone can read this. You appear as &quot;Verified buyer&quot;. Phone numbers and links are hidden.</p>
        </>
      ) : null}
      {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" className="min-h-11 flex-1" disabled={rating === 0} loading={busy}>{saved ? 'Save changes' : 'Send rating'}</Button>
        {onCancel ? <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button> : null}
      </div>
    </form>
  );
}

/** What the buyer sent for one booking, the vendor's answer, and a way to change it while that is allowed. */
export function OwnRating({ bookingId }: { bookingId: string }) {
  const [own, setOwn] = useState<OwnReview | null>(null);
  const [editing, setEditing] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void loadOwnReview(bookingId).then((res) => live && res.ok && setOwn(res.data));
    return () => {
      live = false;
    };
  }, [bookingId, round]);
  if (!own) return null;
  return (
    <section aria-label="Your rating" className="space-y-2 rounded-[1.5rem] border border-border/70 bg-card p-4">
      <h2 className="text-base font-extrabold text-foreground">Your rating</h2>
      {editing ? (
        <RatingForm target={{ bookingId }} saved={own} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); setRound((n) => n + 1); }} />
      ) : (
        <>
          <Stars tenths={own.rating * 10} className="text-xl" />
          {own.tags.length ? <p className="text-sm text-muted-foreground">{own.tags.map(tagLabel).filter(Boolean).join(' · ')}</p> : null}
          {own.comment ? <p className="whitespace-pre-line break-words text-sm text-foreground">{own.comment}</p> : null}
          {own.reply ? <p className="rounded-2xl bg-card-muted p-3 text-sm text-foreground"><span className="font-bold">The vendor answered: </span>{own.reply}</p> : null}
          {own.hidden ? <p className="text-sm text-muted-foreground">AskAlert took this rating down because of our review rules. Other buyers cannot see it.</p> : null}
          {own.edit_until ? (
            <div className="flex flex-wrap items-center gap-x-3">
              <Button type="button" variant="secondary" onClick={() => setEditing(true)}>Change it</Button>
              <span className="text-xs text-muted-foreground">Until {longDate(own.edit_until)}</span>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
