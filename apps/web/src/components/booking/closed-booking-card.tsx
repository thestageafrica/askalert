'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';
import { navigateStatic, requestHref } from '../../lib/app/static-nav';
import {
  askMoreVendors,
  buyerMoneyLine,
  includeVendorAgain,
  proposeNewTime,
  reopenRequest,
  requestAppeal,
  setChatFree,
  vendorMoneyLine,
  type ClosedBooking,
  type ReopenResult,
} from '../../lib/app/closed-booking-remote';

const naira = (minor: number) => formatNaira(createMoney(minor));

/** What a closed booking says and what each side may still do. The server decides every rule. */
export function ClosedBookingCard({
  bookingId,
  closed,
  onChanged,
}: {
  bookingId: string;
  closed: ClosedBooking;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAppeal, setShowAppeal] = useState(false);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const isBuyer = closed.role === 'buyer';
  const who = closed.cancelled_by === 'buyer' ? 'the buyer' : closed.cancelled_by === 'vendor' ? 'the vendor' : 'AskAlert';

  const run = async (key: string, action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    const client = authClient();
    if (!client) return;
    setBusy(key);
    setError(null);
    const result = await action();
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setShowAppeal(false);
    setNote('');
    onChanged();
  };

  const client = authClient();
  const goOpen = async (key: string, action: () => Promise<ReopenResult>) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    const result = await action();
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (result.state === 'waiting_vendor') {
      // Same vendor again: they were asked for a new quote. Stay here and say so.
      setNotice('Done. We asked the vendor for a new quote. You will see it on this request when it arrives.');
      onChanged();
      return;
    }
    if (closed.role === 'buyer' && closed.reopen) {
      navigateStatic(requestHref(closed.reopen.request_id));
    }
  };
  const appealWord = closed.appeal.kind === 'appeal' ? 'appeal' : 'review';

  return (
    <section aria-label="This booking is closed" className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Closed by {who}</h2>
      <p className="mt-2 text-base font-extrabold text-foreground">{closed.reason}</p>
      {closed.under_review ? (
        <p role="status" className="mt-2 text-sm font-semibold text-foreground">
          AskAlert is looking at this booking. We will tell you what we decide.
        </p>
      ) : null}

      <p className="mt-3 rounded-2xl bg-card-muted px-3 py-2 text-sm font-semibold text-foreground">
        {closed.role === 'buyer' ? buyerMoneyLine(closed.money, naira) : vendorMoneyLine(closed.money, naira)}
      </p>

      {closed.role === 'buyer' && closed.receipts.length > 0 ? (
        <div className="mt-3">
          <h3 className="text-sm font-extrabold text-foreground">Receipts</h3>
          <ul className="mt-1 space-y-2">
            {closed.receipts.map((r) => (
              <li key={r.payment_id} className="rounded-2xl border border-border/60 px-3 py-2 text-sm">
                <p className="font-semibold text-foreground">
                  {r.label} · {naira(r.amount_minor)}
                  {r.receipt_number ? <span className="text-muted-foreground"> · #{r.receipt_number}</span> : null}
                </p>
                {r.processing_fee_minor ? (
                  <p className="text-muted-foreground">Includes a {naira(r.processing_fee_minor)} payment processing fee</p>
                ) : null}
                {r.credit_notes.map((c) => (
                  <p key={c.number} className="text-muted-foreground">
                    Credit note #{c.number} · {naira(c.amount_minor)}
                  </p>
                ))}
                <Button href={`/checkout/?id=${encodeURIComponent(r.payment_id)}`} variant="secondary" className="mt-2 min-h-11">
                  View receipt
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {closed.role === 'buyer' && closed.reopen ? (
        <div className="mt-4 rounded-2xl border border-border/60 p-3">
          <h3 className="text-sm font-extrabold text-foreground">What next</h3>
          {closed.reopen.available ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                We bring back other quotes that are still valid before asking anyone new. Your inspection fee for this booking is not moved to the next one; a new booking has its own invoice.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  className="min-h-11"
                  loading={busy === 'reopen'}
                  onClick={() => client && void goOpen('reopen', () => reopenRequest(client, bookingId, false))}
                >
                  Find another vendor
                </Button>
                {closed.reopen.same_vendor_ok ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11"
                    loading={busy === 'same'}
                    onClick={() => client && void goOpen('same', () => reopenRequest(client, bookingId, true))}
                  >
                    Book the same vendor again
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
          {closed.reopen.reopened ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground">Your request is open again.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button href={requestHref(closed.reopen.request_id)} className="min-h-11">
                  See your quotes
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  loading={busy === 'more'}
                  onClick={() => client && void run('more', () => askMoreVendors(client, closed.reopen!.request_id))}
                >
                  Ask more vendors
                </Button>
              </div>
              {closed.reopen.left_out.map((v) => (
                <div key={v.vendor_profile_id} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">{v.name ?? 'The vendor'} is left out of this request.</span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11"
                    loading={busy === 'incl:' + v.vendor_profile_id}
                    onClick={() => client && void run('incl:' + v.vendor_profile_id, () => includeVendorAgain(client, closed.reopen!.request_id, v.vendor_profile_id))}
                  >
                    Include again
                  </Button>
                </div>
              ))}
            </>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {closed.chat.can_propose ? (
          <Button
            type="button"
            className="min-h-11"
            loading={busy === 'propose'}
            onClick={() => client && void run('propose', () => proposeNewTime(client, bookingId))}
          >
            Offer a new time
          </Button>
        ) : null}
        {!isBuyer && closed.chat.proposal_sent ? (
          <p className="self-center text-sm text-muted-foreground">Your message was sent. The buyer can reply here.</p>
        ) : null}
        {isBuyer && closed.chat.can_opt_in ? (
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            loading={busy === 'chat'}
            onClick={() => client && void run('chat', () => setChatFree(client, bookingId, !closed.chat.opted_in))}
          >
            {closed.chat.opted_in ? 'Stop the vendor writing to me' : 'Let the vendor write to me'}
          </Button>
        ) : null}
        {closed.appeal.available && !showAppeal ? (
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => setShowAppeal(true)}>
            {closed.appeal.kind === 'appeal' ? 'Appeal this decision' : 'Ask for a review'}
          </Button>
        ) : null}
      </div>
      {closed.chat.rule === 'locked' ? (
        <p className="mt-2 text-sm text-muted-foreground">The chat is paused while this is reviewed. You can still read it.</p>
      ) : null}
      {closed.chat.rule === 'read_only' ? (
        <p className="mt-2 text-sm text-muted-foreground">The chat is read-only now. It closed 7 days after the booking.</p>
      ) : null}
      {closed.appeal.sent ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {closed.appeal.open ? `Your ${appealWord} was sent. We will tell you the outcome.` : `Your ${appealWord} was reviewed.`}
        </p>
      ) : null}

      {showAppeal ? (
        <div className="mt-3 space-y-2">
          <label htmlFor="appeal-note" className="text-sm font-semibold text-foreground">
            Tell us why (one {appealWord} only)
          </label>
          <textarea
            id="appeal-note"
            rows={4}
            maxLength={1000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="min-h-28 w-full rounded-2xl border border-border bg-card-muted px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground"
          />
          <div className="flex gap-2">
            <Button
              type="button"
              className="min-h-11"
              loading={busy === 'appeal'}
              disabled={note.trim().length < 10}
              onClick={() => client && void run('appeal', () => requestAppeal(client, bookingId, note.trim()))}
            >
              Send
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setShowAppeal(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="mt-2 text-sm font-semibold text-foreground">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
