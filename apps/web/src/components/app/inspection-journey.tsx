'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  INSPECTION_CREDIT_COPY,
  createMoney,
  formatNaira,
  parseNairaInput,
} from '@askalert/payments/browser';
import { Button, Input } from '@askalert/ui';
import {
  acceptRemoteBuyerQuote,
  applyRemoteInspectionEvent,
  getRemoteInspectionForQuote,
  initiateRemoteInspectionPayment,
  initiateRemotePayment,
  openRemoteWarrantyClaim,
  submitRemoteBuyerReview,
  type RemoteInspectionBooking,
} from '../../lib/app/buyer-remote';
import { navigateStatic } from '../../lib/app/static-nav';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import type { Quote } from '../../lib/app/types';

function eventId(prefix: string): string {
  return `${prefix}:${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now()}`;
}

export function InspectionJourney({
  requestId,
  quote,
  onClose,
}: {
  requestId: string;
  quote: Quote;
  onClose: () => void;
}) {
  const [booking, setBooking] = useState<RemoteInspectionBooking | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [parts, setParts] = useState('20000');
  const [labour, setLabour] = useState('25000');
  const [other, setOther] = useState('0');
  const [rating, setRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const client = authClient();
    if (!webSupabaseEnabled() || !client) {
      setError('Sign in with Supabase to run the live inspection path.');
      setLoading(false);
      return;
    }
    const result = await getRemoteInspectionForQuote(client, quote.id);
    if (!result.ok) {
      setError(result.error);
      setLoading(false);
      return;
    }
    setBooking(result.booking);
    setLoading(false);
  }, [quote.id]);

  useEffect(() => {
    void refresh();
  }, [refresh, requestId]);

  const ensureAccepted = async (): Promise<RemoteInspectionBooking | null> => {
    const client = authClient();
    if (!client) return null;
    if (booking) return booking;
    setBusy(true);
    const accepted = await acceptRemoteBuyerQuote(client, quote.id);
    if (!accepted.ok) {
      setError(accepted.error);
      setBusy(false);
      return null;
    }
    await refresh();
    const again = await getRemoteInspectionForQuote(client, quote.id);
    setBusy(false);
    if (!again.ok || !again.booking) {
      setError(again.ok ? 'Inspection booking was not created.' : again.error);
      return null;
    }
    setBooking(again.booking);
    return again.booking;
  };

  const runEvent = async (
    current: RemoteInspectionBooking,
    type: string,
    payload: Record<string, unknown> = {},
  ) => {
    const client = authClient();
    if (!client) return;
    setBusy(true);
    setError(null);
    const result = await applyRemoteInspectionEvent(
      client,
      current.id,
      type,
      eventId(type),
      payload,
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await refresh();
  };

  const pay = async (current: RemoteInspectionBooking, purpose: 'fee' | 'job') => {
    const client = authClient();
    if (!client) return;
    setBusy(true);
    setError(null);
    // Step 1: create (or retrieve) the payments row via RPC.
    const started = await initiateRemoteInspectionPayment(client, current.id, purpose);
    if (!started.ok) {
      setBusy(false);
      setError(started.error);
      return;
    }
    // Step 2: get the Flutterwave checkout URL from the edge function.
    const checkout = await initiateRemotePayment(client, started.paymentId);
    setBusy(false);
    if (!checkout.ok) {
      if (checkout.code === 'not_signed_in') {
        const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
        navigateStatic(`/auth/sign-in/?returnTo=${returnTo}`);
        return;
      }
      setError(checkout.error);
      return;
    }
    // Step 3: redirect to Flutterwave hosted checkout.
    navigateStatic(checkout.checkoutUrl);
  };

  const fee = quote.inspectionFeeMinor ?? quote.priceMinor;
  const state = booking?.state ?? 'INSPECTION_REQUESTED';
  const split = booking?.split ?? null;
  const onsiteQuote = booking?.quote ?? null;

  if (loading) {
    return (
      <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
        <p className="text-sm text-muted-foreground">Loading inspection…</p>
      </section>
    );
  }

  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Inspection</p>
          <h2 className="mt-1 text-lg font-extrabold text-foreground">{quote.vendorAlias}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {quote.verified ? 'Verified ID · Passport photo · Address check' : 'Verification in progress'}
            {' · '}
            {quote.rating != null ? `${quote.rating.toFixed(1)} rating` : 'No ratings yet'}
            {quote.distanceKm != null ? ` · ${quote.distanceKm} km` : ''}
          </p>
        </div>
        <Button variant="ghost" className="min-h-11" onClick={onClose}>
          Close
        </Button>
      </div>

      <p className="mt-3 text-sm text-foreground">{INSPECTION_CREDIT_COPY}</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Visit fee {formatNaira(createMoney(fee))}
        {quote.earliestSlot ? ` · Earliest ${quote.earliestSlot}` : ''}
        {quote.fromPriceMinor ? ` · Jobs from ${formatNaira(createMoney(quote.fromPriceMinor))}` : ''}
      </p>
      <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Status · {state.replaceAll('_', ' ')}
      </p>

      {!booking || state === 'INSPECTION_REQUESTED' || state === 'ACCEPTED' ? (
        <div className="mt-4 space-y-3">
          {!booking || state === 'INSPECTION_REQUESTED' ? (
            <Button
              className="min-h-11 w-full"
              loading={busy}
              onClick={() => void ensureAccepted()}
            >
              Accept this vendor
            </Button>
          ) : null}
          {booking && state === 'ACCEPTED' ? (
            <Button
              className="min-h-11 w-full"
              loading={busy}
              onClick={() => void runEvent(booking, 'schedule', { at: new Date().toISOString() })}
            >
              Keep the earliest slot
            </Button>
          ) : null}
        </div>
      ) : null}

      {booking && state === 'SCHEDULED' ? (
        <Button
          className="mt-4 min-h-11 w-full"
          loading={busy}
          onClick={() => void pay(booking, 'fee')}
        >
          Pay visit fee
        </Button>
      ) : null}

      {booking && state === 'FEE_PAID' ? (
        <div className="mt-4 space-y-3">
          <p className="rounded-2xl bg-surface-subtle px-3 py-3 text-sm text-foreground">
            Read this code to the vendor when they arrive:{' '}
            <span className="font-extrabold tracking-widest">{booking.check_in_code}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            The vendor confirms arrival from their bookings desk with this code. Refresh to see the next
            step after they check in.
          </p>
          <Button variant="secondary" className="min-h-11 w-full" onClick={() => void refresh()}>
            Refresh status
          </Button>
        </div>
      ) : null}

      {booking && state === 'ARRIVED' ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Vendor is on site and preparing an itemised quote. Refresh when it arrives.
        </p>
      ) : null}

      {booking && state === 'QUOTE_SUBMITTED' && onsiteQuote ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-foreground">
            Quote {formatNaira(createMoney(Number(onsiteQuote.totalMinor ?? 0)))}. Warranty{' '}
            {String(onsiteQuote.warrantyDays ?? 7)} days.
          </p>
          <Button
            className="min-h-11 w-full"
            loading={busy}
            onClick={() => void runEvent(booking, 'approve_quote', { at: new Date().toISOString() })}
          >
            Approve quote
          </Button>
          <Button
            variant="secondary"
            className="min-h-11 w-full"
            loading={busy}
            onClick={() => void runEvent(booking, 'close')}
          >
            Don&apos;t hire this vendor
          </Button>
        </div>
      ) : null}

      {booking && state === 'QUOTE_APPROVED' ? (
        <Button
          className="mt-4 min-h-11 w-full"
          loading={busy}
          onClick={() => void pay(booking, 'job')}
        >
          Pay job balance
        </Button>
      ) : null}

      {booking && state === 'JOB_PAID' ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Job paid. The vendor will start from their bookings desk.
        </p>
      ) : null}

      {booking && state === 'IN_PROGRESS' ? (
        <p className="mt-4 text-sm text-muted-foreground">Job in progress. Refresh when the vendor marks it done.</p>
      ) : null}

      {booking && (state === 'COMPLETED' || state === 'WARRANTY') ? (
        <div className="mt-4 space-y-3">
          {!booking.has_review ? (
            <>
              <label className="block text-sm font-bold" htmlFor="insp-rating">
                Rating
              </label>
              <Input
                id="insp-rating"
                inputMode="numeric"
                value={String(rating)}
                onChange={(event) => setRating(Math.min(5, Math.max(1, Number(event.target.value) || 1)))}
              />
              <Input
                label="Comment (optional)"
                value={reviewComment}
                onChange={(event) => setReviewComment(event.target.value)}
              />
              <Button
                className="min-h-11 w-full"
                loading={busy}
                onClick={() => {
                  const client = authClient();
                  if (!client || !booking) return;
                  setBusy(true);
                  void submitRemoteBuyerReview(client, {
                    inspectionBookingId: booking.id,
                    rating,
                    comment: reviewComment,
                  }).then(async (result) => {
                    setBusy(false);
                    if (!result.ok) {
                      setError(result.error);
                      return;
                    }
                    setNotice('Thanks for the review.');
                    await refresh();
                  });
                }}
              >
                Submit review
              </Button>
            </>
          ) : (
            <p className="text-sm text-foreground">Review saved. Thank you.</p>
          )}
          <Button
            variant="secondary"
            className="min-h-11 w-full"
            loading={busy}
            onClick={() => {
              const client = authClient();
              if (!client || !booking) return;
              setBusy(true);
              void openRemoteWarrantyClaim(client, {
                inspectionBookingId: booking.id,
                summary: 'Fault returned within the warranty window for this inspection job.',
              }).then(async (result) => {
                setBusy(false);
                if (!result.ok) {
                  setError(result.error);
                  return;
                }
                setNotice('Warranty claim opened.');
                await refresh();
              });
            }}
          >
            Fault returned
          </Button>
        </div>
      ) : null}

      {state === 'CLOSED' ? (
        <p className="mt-4 text-sm text-foreground">
          No job. The visit fee stays split. AskAlert keeps its share and the vendor keeps theirs.
        </p>
      ) : null}

      {split && typeof split === 'object' ? (
        <dl className="mt-4 space-y-1 text-sm">
          {'feeMinor' in split ? (
            <div className="flex justify-between gap-3">
              <dt>Visit fee</dt>
              <dd>{formatNaira(createMoney(Number(split.feeMinor ?? 0)))}</dd>
            </div>
          ) : null}
          {'buyerJobMinor' in split ? (
            <div className="flex justify-between gap-3">
              <dt>You pay for the job</dt>
              <dd>{formatNaira(createMoney(Number(split.buyerJobMinor ?? 0)))}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {/* Vendor-only on-site quote helper for demo desks that share this surface offline */}
      {!webSupabaseEnabled() ? (
        <div className="mt-4 space-y-3 border-t border-border/60 pt-4">
          <Input label="Parts (naira)" value={parts} onChange={(event) => setParts(event.target.value)} />
          <Input label="Labour (naira)" value={labour} onChange={(event) => setLabour(event.target.value)} />
          <Input label="Other (naira)" value={other} onChange={(event) => setOther(event.target.value)} />
          <p className="text-xs text-muted-foreground">
            Offline preview only. Live path uses vendor bookings +{' '}
            {formatNaira(
              createMoney(
                (parseNairaInput(parts) ?? 0) +
                  (parseNairaInput(labour) ?? 0) +
                  (parseNairaInput(other) ?? 0),
              ),
            )}
            .
          </p>
          <Input
            label="Vendor check-in code"
            inputMode="numeric"
            maxLength={4}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </div>
      ) : null}

      {notice ? <p className="mt-3 text-sm font-medium text-foreground">{notice}</p> : null}
      {error ? <p className="mt-3 text-sm font-medium text-danger">{error}</p> : null}
    </section>
  );
}
