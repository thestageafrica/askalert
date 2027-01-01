'use client';

import { RecordPayments } from './payment-links';
import { RecordCode, RecordPeople } from '../record-code';
import { Gate } from '../gate';
import type { AdminAction } from '../../lib/permissions';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { ConfirmDialog, EmptyState, ErrorState, FILTER_FIELD_CLASS, LoadingRows, PageHeader, Notice, StatusBadge } from '../admin-ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import {
  flagLabel,
  isOverdue,
  paymentFlagListSchema,
  type PaymentFlag,
  priceCaseListSchema,
  priceReasonLabel,
  reviewError,
  reviewListSchema,
  type PriceCaseList,
  type ReviewList,
} from '../../lib/money-reviews';

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-NG') : 'no');

type Choice = { label: string; fn: AdminAction; args: Record<string, unknown>; confirm: string; primary?: boolean };

/** One item: the facts, a note for the record, and the decisions. */
function ReviewItem({
  title,
  due,
  bookingId,
  flags,
  choices,
  onDone,
  children,
}: {
  title: string;
  due?: string | null;
  bookingId: string | null;
  flags?: string[];
  choices: Choice[];
  onDone: () => void;
  children: ReactNode;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Choice | null>(null);

  const run = async (c: Choice) => {
    const sb = adminBrowserClient();
    if (!sb) { setError('Sign in required.'); return; }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await adminRpc(sb, c.fn, { ...c.args, p_note: note.trim() });
    setBusy(false);
    setPending(null);
    if (rpcError) { setError(reviewError(rpcError.message)); return; }
    onDone();
  };

  return (
    <li className="space-y-3 rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-extrabold">{title}</p>
        {due ? <StatusBadge tone={isOverdue(due) ? 'danger' : 'neutral'}>{isOverdue(due) ? 'Past target' : `Decide by ${when(due)}`}</StatusBadge> : null}
      </div>
      <div className="space-y-1 text-muted-foreground">{children}</div>
      {flags && flags.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Flags">
          {flags.map((f) => (
            <li key={f}><StatusBadge tone="warning">{flagLabel(f)}</StatusBadge></li>
          ))}
        </ul>
      ) : null}
      <label className="block text-xs font-semibold">
        Note for the record
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className={`${FILTER_FIELD_CLASS} mt-1 py-2 text-sm`} />
      </label>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <RecordCode id={bookingId} /> <RecordPeople id={bookingId} />
        <RecordPayments kind="booking" id={bookingId} />
        {bookingId ? (
          <Link href={`/bookings/detail/?id=${encodeURIComponent(bookingId)}`} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
            Open the booking
          </Link>
        ) : null}
        {choices.map((c) => (
          <Gate key={c.label} rpc={c.fn}>
            <Button type="button" variant={c.primary ? 'primary' : 'ghost'} disabled={busy} onClick={() => setPending(c)}>
              {c.label}
            </Button>
          </Gate>
        ))}
      </div>
      <ConfirmDialog
        open={pending !== null}
        busy={busy}
        title={pending?.label ?? ''}
        description={pending?.confirm ?? ''}
        confirmLabel={pending?.label ?? 'Confirm'}
        onCancel={() => setPending(null)}
        onConfirm={() => pending && void run(pending)}
      />
    </li>
  );
}

function Section({ title, about, empty, children }: { title: string; about: string; empty: boolean; children: ReactNode }) {
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-lg font-extrabold">{title}</h3>
        <p className="text-sm text-muted-foreground">{about}</p>
      </div>
      {empty ? <EmptyState title="Nothing waiting" description="You are up to date here." /> : <ul className="space-y-3">{children}</ul>}
    </div>
  );
}

export function MoneyReviewsDesk() {
  const [reviews, setReviews] = useState<ReviewList | null>(null);
  const [prices, setPrices] = useState<PriceCaseList | null>(null);
  const [chat, setChat] = useState<PaymentFlag[]>([]);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const [r, p, c] = await Promise.all([adminRpc(sb, 'admin_list_inspection_reviews'), adminRpc(sb, 'admin_list_price_cases'), adminRpc(sb, 'admin_list_payment_flags')]);
    const parsedChat = paymentFlagListSchema.safeParse(c.data);
    setChat(parsedChat.success ? parsedChat.data : []);
    const parsedReviews = reviewListSchema.safeParse(r.data);
    const parsedPrices = priceCaseListSchema.safeParse(p.data);
    setFailed(!parsedReviews.success || !parsedPrices.success);
    setReviews(parsedReviews.success ? parsedReviews.data : { payouts: [], refunds: [] });
    setPrices(parsedPrices.success ? parsedPrices.data : { cases: [], goodwill: [], goodwill_this_month_minor: 0 });
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  return (
    <section className="space-y-6" aria-labelledby="money-reviews">
      <PageHeader eyebrow="Money" title={<span id="money-reviews">Inspection money</span>} description="Nothing here is paid out or refunded until you decide. A refund goes back to the way the buyer paid. Flags are information only: nobody is penalised by them." />
      {failed ? <ErrorState message="Could not load everything." onRetry={() => void reload()} /> : null}
      {reviews === null || prices === null ? (
        <LoadingRows rows={3} label="Loading reviews" />
      ) : (
        <>
          <Section title="Refunds to approve" about="Asked for by a cancellation or a missed visit." empty={reviews.refunds.length === 0}>
            {reviews.refunds.map((q) => (
              <ReviewItem
                key={q.id}
                title={`${q.words ?? formatNairaFromKobo(q.amount_minor)} · ${q.reason_code.replaceAll('_', ' ')}`}
                due={q.due_at}
                bookingId={q.booking_id}
                flags={q.flags}
                onDone={() => void reload()}
                choices={q.reason_code === 'plan_refund' ? [] : [
                  { label: 'Approve refund', primary: true, fn: 'admin_decide_refund_request', args: { p_request_id: q.id, p_outcome: 'approve' }, confirm: `Refund ${q.words ?? formatNairaFromKobo(q.amount_minor)} to the buyer's original payment?` },
                  { label: 'Reject', fn: 'admin_decide_refund_request', args: { p_request_id: q.id, p_outcome: 'reject' }, confirm: 'Reject this refund?' },
                ]}
              >
                {q.reason_code === 'plan_refund' ? (
                  <p>
                    A super admin or finance decides this on{' '}
                    {q.payment_id ? <Link className="font-bold underline" href={`/payments/detail/?id=${q.payment_id}`}>the payment’s page</Link> : 'the payment’s page'}.
                  </p>
                ) : (
                  <>
                    <p>Vendor: {q.vendor_name ?? 'Unknown'}</p>
                    <p>Checked in: {when(q.checked_in_at)}{q.checked_in_at ? (q.code_confirmed ? ' (buyer code matched)' : ' (no code)') : ''}</p>
                  </>
                )}
              </ReviewItem>
            ))}
          </Section>

          <Section title="Job price cases" about="The vendor has not sent a price, or the buyer reported a problem." empty={prices.cases.length === 0}>
            {prices.cases.map((c) => (
              <ReviewItem
                key={c.id}
                title={priceReasonLabel(c.reason)}
                due={c.due_at}
                bookingId={c.booking_id}
                onDone={() => void reload()}
                choices={[
                  { label: 'Refund the fee', primary: true, fn: 'admin_resolve_price_case', args: { p_case_id: c.id, p_outcome: 'refund' }, confirm: `Refund the ${formatNairaFromKobo(c.fee_minor)} inspection fee to the buyer's original payment? AskAlert's share is charged to goodwill and recorded as owed by the vendor.` },
                  { label: 'Give the vendor more time', fn: 'admin_resolve_price_case', args: { p_case_id: c.id, p_outcome: 'more_time' }, confirm: 'Restart the time to send the price?' },
                ]}
              >
                <p>Vendor: {c.vendor_name ?? 'Unknown'} · Fee {formatNairaFromKobo(c.fee_minor)}</p>
                <p>Checked in: {when(c.checked_in_at)}{c.checked_in_at ? (c.code_confirmed ? ' (buyer code matched)' : ' (no code)') : ''}</p>
              </ReviewItem>
            ))}
          </Section>

          <Section title="Vendor payouts to review" about="Approving makes the share payable once the job price is sent, or once a viewing is complete. Release it on the Payouts screen." empty={reviews.payouts.length === 0}>
            {reviews.payouts.map((p) => (
              <ReviewItem
                key={p.id}
                title={`${formatNairaFromKobo(p.amount_minor)} to ${p.vendor_name ?? 'vendor'}${p.status === 'pending' ? '' : ` · ${p.status.replaceAll('_', ' ')}`}`}
                due={p.due_at}
                bookingId={p.booking_id}
                flags={p.flags}
                onDone={() => void reload()}
                choices={[
                  { label: 'Approve', primary: true, fn: 'admin_decide_inspection_review', args: { p_payout_id: p.id, p_outcome: 'approve' }, confirm: 'Approve this payout?' },
                  { label: 'Ask for more information', fn: 'admin_decide_inspection_review', args: { p_payout_id: p.id, p_outcome: 'request_info' }, confirm: 'Ask the vendor for more information?' },
                  { label: 'Reject', fn: 'admin_decide_inspection_review', args: { p_payout_id: p.id, p_outcome: 'reject' }, confirm: 'Reject this payout? It stays unpaid.' },
                ]}
              >
                <p>Checked in: {when(p.checked_in_at)} · Buyer code: {p.code_confirmed ? 'matched' : 'not confirmed'} · Time on site: {p.minutes_on_site == null ? 'unknown' : `${p.minutes_on_site} min`}</p>
                <p>{p.viewing ? 'Property viewing (no job price)' : `Job price sent: ${p.price_sent ? 'yes' : 'no'}`} · Filtered chat messages: {p.chat_flags} · Earlier bookings between them: {p.prior_bookings}</p>
                {p.note ? <p>Last note: {p.note}</p> : null}
              </ReviewItem>
            ))}
          </Section>

          <Section title="Chat asking for payment" about="A message looks like a request to pay outside AskAlert. Account numbers stay hidden." empty={chat.length === 0}>
            {chat.map((m) => (
              <ReviewItem
                key={m.id}
                title={`From the ${m.sender_role}${m.request_ref ? ` · ${m.request_ref}` : ''}`}
                bookingId={null}
                onDone={() => void reload()}
                choices={[{ label: 'Mark checked', primary: true, fn: 'admin_check_payment_flag', args: { p_flag_id: m.id }, confirm: 'Mark this message as checked?' }]}
              >
                <p>{when(m.created_at)}</p>
                <p className="text-foreground">{m.message}</p>
              </ReviewItem>
            ))}
          </Section>

          <Section title="Owed by vendors" about={`Goodwill charged this month: ${formatNairaFromKobo(prices.goodwill_this_month_minor)}.`} empty={prices.goodwill.length === 0}>
            {prices.goodwill.map((g) => (
              <ReviewItem
                key={g.id}
                title={`${formatNairaFromKobo(g.recoverable_minor)} owed by ${g.vendor_name ?? 'vendor'}`}
                bookingId={g.booking_id}
                onDone={() => void reload()}
                choices={[
                  { label: 'Mark recovered', primary: true, fn: 'admin_settle_goodwill', args: { p_entry_id: g.id, p_status: 'recovered' }, confirm: 'Mark this amount as recovered?' },
                  { label: 'Write off', fn: 'admin_settle_goodwill', args: { p_entry_id: g.id, p_status: 'written_off' }, confirm: 'Write this amount off?' },
                ]}
              >
                <p>Refunded to the buyer: {formatNairaFromKobo(g.refund_minor)}</p>
              </ReviewItem>
            ))}
          </Section>
        </>
      )}
    </section>
  );
}
