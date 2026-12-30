'use client';

import { RecordPayments } from './payment-links';
import { RecordCode, RecordPeople } from '../record-code';
import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { ConfirmDialog, EmptyState, ErrorState, FILTER_FIELD_CLASS, FilterChips, LoadingRows, Notice, PageHeader, StatusBadge } from '../admin-ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import {
  APPEAL_OUTCOME_HELP,
  APPEAL_OUTCOME_LABELS,
  appealKind,
  bookingAppealListSchema,
  buildAppealArgs,
  type AppealOutcome,
  type BookingAppeal,
} from '../../lib/booking-appeals';

function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString('en-NG') : 'never';
}

function errorText(message: string): string {
  if (message.includes('different_reviewer')) return 'You made this decision, so another person has to review the appeal.';
  if (message.includes('permission_denied')) return 'Only operations or super admins can close an appeal.';
  if (message.includes('reason_required')) return 'Write a note for the record (at least 10 characters).';
  return 'Could not close the appeal. Try again.';
}

function ClosePanel({ a, onDone }: { a: BookingAppeal; onDone: (message: string) => void }) {
  const [outcome, setOutcome] = useState<AppealOutcome>('unchanged');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const review = () => {
    const built = buildAppealArgs(a, outcome, note);
    if (!built.ok) { setError(built.error); return; }
    setError(null);
    setAsking(true);
  };

  const run = async () => {
    const sb = adminBrowserClient();
    if (!sb) { setError('Sign in required.'); return; }
    const built = buildAppealArgs(a, outcome, note);
    if (!built.ok) { setError(built.error); return; }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await adminRpc(sb, 'admin_close_booking_appeal', built.args);
    setBusy(false);
    setAsking(false);
    if (rpcError) { setError(errorText(rpcError.message)); return; }
    onDone('Appeal closed. The person who sent it has been told it was reviewed.');
  };

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border/60 bg-card-muted p-3">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Outcome</legend>
        {(Object.keys(APPEAL_OUTCOME_LABELS) as AppealOutcome[]).map((o) => (
          <Button key={o} type="button" variant={outcome === o ? 'primary' : 'ghost'} onClick={() => setOutcome(o)}>
            {APPEAL_OUTCOME_LABELS[o]}
          </Button>
        ))}
      </fieldset>
      <p className="text-xs text-muted-foreground">{APPEAL_OUTCOME_HELP[outcome]}</p>
      <label className="block text-xs font-semibold">
        Note for the record (what you checked, who you spoke to)
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          className={`${FILTER_FIELD_CLASS} mt-1 py-2 text-sm`}
        />
      </label>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button type="button" onClick={review}>Review and close</Button>
      <ConfirmDialog
        open={asking}
        busy={busy}
        title={`${APPEAL_OUTCOME_LABELS[outcome]}?`}
        description={APPEAL_OUTCOME_HELP[outcome]}
        confirmLabel="Close the appeal"
        onCancel={() => setAsking(false)}
        onConfirm={() => void run()}
      />
    </div>
  );
}

export function BookingAppealsDesk() {
  const [rows, setRows] = useState<BookingAppeal[] | null>(null);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data, error } = await adminRpc(sb, 'admin_list_booking_appeals', { p_status: filter });
    const parsed = bookingAppealListSchema.safeParse(data);
    if (error || !parsed.success) { setFailed(true); setRows([]); return; }
    setFailed(false);
    setRows(parsed.data);
  }, [filter]);

  useEffect(() => { void reload(); }, [reload]);

  return (
    <section className="space-y-4" aria-labelledby="booking-appeals">
      <PageHeader eyebrow="Trust and safety" title={<span id="booking-appeals">Appeals and review requests</span>} description="A buyer or vendor can send one appeal in the 7 days after a decision, or one review request in the 7 days after a booking closes with no decision. Check the booking, contact both sides, then close it with a note. If the decision changes, make the refund or payout change on the other screens first." />
      <FilterChips label="Show" value={filter} onChange={setFilter} options={[{ value: 'open', label: 'Needs a reply' }, { value: 'all', label: 'All' }]} />
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      {failed ? <ErrorState message="Could not load the appeals." onRetry={() => void reload()} /> : null}
      {rows === null ? (
        <LoadingRows rows={2} label="Loading appeals" />
      ) : rows.length === 0 && !failed ? (
        <EmptyState title={filter === 'open' ? 'No appeals are waiting' : 'No appeals yet'} description="Appeals and review requests show up here." />
      ) : (
        <ul className="space-y-3">
          {rows.map((a) => {
            const waiting = a.status === 'open';
            return (
              <li key={a.id} className="rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-extrabold">{a.by_role === 'buyer' ? 'Buyer' : 'Vendor'} {appealKind(a)}</p>
                  <StatusBadge tone={waiting ? 'warning' : 'success'}>{waiting ? 'Waiting' : 'Closed'}</StatusBadge>
                </div>
                <div className="mt-2 space-y-1 text-muted-foreground">
                  <p>Booking closed because: {a.closed_reason ?? 'not recorded'}</p>
                  {a.decided_on ? <p>Admin decision on: {when(a.decided_on)}</p> : <p>No admin decision was made.</p>}
                  <p>Sent: {when(a.created_at)}</p>
                </div>
                <p className="mt-2 rounded-lg bg-card-muted px-3 py-2">{a.note}</p>
                {!waiting ? (
                  <p className="mt-2 text-xs">
                    Result: <strong>{a.outcome ? APPEAL_OUTCOME_LABELS[a.outcome] : 'closed'}</strong>
                    {a.decision_note ? ` · ${a.decision_note}` : ''} · {when(a.decided_at)}
                  </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    href={`/bookings/detail/?id=${encodeURIComponent(a.booking_id)}`}
                    className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                  >
                    Open the booking
                  </Link>
                    <RecordCode id={a.booking_id} /> <RecordPeople id={a.booking_id} />
                    <RecordPayments kind="booking" id={a.booking_id} />
                  {waiting ? (
                    <Button type="button" variant="secondary" onClick={() => setOpenId(openId === a.id ? null : a.id)}>
                      {openId === a.id ? 'Close' : 'Review and reply'}
                    </Button>
                  ) : null}
                </div>
                {waiting && openId === a.id ? (
                  <Gate rpc="admin_close_booking_appeal"><ClosePanel a={a} onDone={(m) => { setNotice(m); setOpenId(null); void reload(); }} /></Gate>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
