'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { requestAppeal } from '../../lib/app/closed-booking-remote';
import { appealOpen, longDate, type SupportCase } from '../../lib/app/support-remote';
import { CheckIcon, ClockIcon } from './icons';

/** Until a decision: how long each side can still answer. */
export function DisputeDeadlines({ item, now }: { item: SupportCase; now: number }) {
  const d = item.dispute;
  if (!d || (item.status !== 'open' && item.status !== 'under_review')) return null;
  const answerLate = d.respond_by ? Date.parse(d.respond_by) <= now : false;
  return (
    <div className="flex gap-3 rounded-2xl border border-border/70 bg-card-muted p-3.5 text-sm text-foreground">
      <ClockIcon className="mt-0.5 shrink-0" />
      <div className="space-y-1">
        {d.respond_by ? (
          <p className="font-extrabold">{answerLate ? 'AskAlert may decide without your answer now. You can still add it.' : `Please answer by ${longDate(d.respond_by)}.`}</p>
        ) : null}
        {d.can_add ? (
          d.evidence_until ? <p>You can add notes and photos until {longDate(d.evidence_until)}.</p> : null
        ) : (
          <p>The time to add notes and photos has ended. AskAlert will ask if we need more.</p>
        )}
      </div>
    </div>
  );
}

/** After a decision: what was decided, what happens next, and one appeal. */
export function DisputeDecision({ item, now, onChanged }: { item: SupportCase; now: number; onChanged: () => Promise<void> }) {
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = item.dispute;
  if (!item.resolution_note && !d?.words) return null;

  const send = async () => {
    const client = authClient();
    if (!client || !item.booking_id) return;
    setBusy(true);
    setError(null);
    const r = await requestAppeal(client, item.booking_id, note.trim());
    setBusy(false);
    if (r.ok) {
      setOpen(false);
      await onChanged();
    } else setError(r.error);
  };

  return (
    <div className="space-y-3 rounded-2xl border border-success/40 bg-success/10 p-3.5 text-foreground">
      <p className="flex items-center gap-2 text-sm font-extrabold">
        <CheckIcon size={18} className="text-success" /> Decision from AskAlert
      </p>
      {d?.words ? (
        <>
          <p className="text-base font-extrabold">{d.words.decision}</p>
          <p className="text-sm">
            <span className="font-bold">Next: </span>
            {d.words.next_step}
          </p>
        </>
      ) : null}
      {item.resolution_note ? <p className="whitespace-pre-line text-sm">{item.resolution_note}</p> : null}
      {d?.appeal ? (
        <p className="text-sm font-semibold">
          {d.appeal.status === 'open' ? 'We have your appeal. Someone else at AskAlert is reading it.' : d.appeal.outcome === 'changed' ? 'We read your appeal and opened the case again.' : 'We read your appeal. The decision stays the same.'}
        </p>
      ) : appealOpen(item, now) ? (
        open ? (
          <div className="space-y-2">
            <label htmlFor={`appeal-${item.id}`} className="block text-sm font-bold">
              Why should we look again?
            </label>
            <textarea
              id={`appeal-${item.id}`}
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-2xl border border-border bg-card px-4 py-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
            <p className="text-xs text-muted-foreground">You can appeal once. A different person reads it.</p>
            {error ? (
              <p role="alert" className="text-sm font-semibold text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="button" loading={busy} disabled={note.trim().length < 10} onClick={() => void send()}>
                Send appeal
              </Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
              Appeal
            </Button>
            <p className="text-xs text-muted-foreground">You can appeal until {longDate(d?.appeal_until ?? '')}.</p>
          </div>
        )
      ) : null}
    </div>
  );
}
