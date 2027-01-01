'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button, Skeleton } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import {
  fetchBookingIdForRequest,
  fetchBookingPlan,
  fetchVendorJobCard,
  money,
  RENT_NOTICE,
  runBookingAction,
  type ActionInput,
  type BookingAction,
  type BookingPlan,
  type VendorJobCard,
} from '../../lib/app/booking-plan';
import { NO_PAYMENT_FAILURE, describeCheckoutFailure } from '../../lib/app/checkout-start';
import { StageBar } from './stage-bar';
import { CheckoutFlow, type CheckoutStart, type CheckoutTarget } from '../app/checkout-flow';
import { chooseSplit } from '../../lib/app/payout-parts';
import { linkProblem } from '../../lib/app/link-check';
import { PayoutPartsCard } from './payout-parts';
import { SupportId } from '../app/support-id';
import { NextActionCard } from './next-action-card';
import { BookingTimeline } from './booking-timeline';
import { VendorJobCardView } from './vendor-job-card';
import { JobQuoteCard } from './job-quote-card';
import { JobTimeCard } from './job-time-card';
import { ArrivalCodeCard } from './arrival-code-card';
import { VisitPhotoCard } from './visit-photo-card';
import { VisitCard } from './visit-card';
import { ReviewCard } from './review-card';
import { OwnRating } from '../vendor-card/rating-form';
import { VendorCheckInCard, showsCheckIn } from './vendor-checkin-card';
import { BookingLinksCard } from './booking-links-card';
import { ClosedBookingCard } from './closed-booking-card';
import { fetchClosedBooking, type ClosedBooking } from '../../lib/app/closed-booking-remote';

type Props = {
  requestId: string;
  vendorName?: string;
  /** The buyer's request reference. The vendor sees the booking's own. */
  reference?: string | null;
  /** Tells the page whether a booking exists, so it can hide the quote list and the autopilot card. */
  onBooking?: (state: 'none' | 'booking') => void;
  /** Goes up when the page knows something changed, so the booking is read at once. */
  turn?: number;
};

type Load =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'error'; message: string }
  | { status: 'ready'; plan: BookingPlan };

/**
 * Stage bar, next action, vendor job card and timeline for one booking. Reads only
 * get_booking_plan (and the vendor card). It refetches whenever the booking's state version
 * changes (realtime) and on a slow timer, so a screen left open never shows an old state.
 */
export function BookingPanel({ requestId, vendorName, reference, onBooking, turn = 0 }: Props) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [card, setCard] = useState<VendorJobCard | null>(null);
  const [closed, setClosed] = useState<ClosedBooking | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** What the one checkout sheet is open for. It is drawn beside the page below, so a refresh of the page never touches it. */
  const [checkout, setCheckout] = useState<CheckoutTarget | null>(null);
  const planRef = useRef<BookingPlan | null>(null);
  const running = useRef(false);
  const bookingIdRef = useRef<string | null>(null);
  const versionRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    const client = authClient();
    if (!client || !webSupabaseEnabled()) {
      setLoad({ status: 'none' });
      return;
    }
    let id = bookingIdRef.current;
    if (!id) {
      const found = await fetchBookingIdForRequest(client, requestId);
      if (!found.ok) {
        setLoad((cur) => (cur.status === 'ready' ? cur : { status: 'error', message: found.error }));
        return;
      }
      id = found.bookingId;
      bookingIdRef.current = id;
    }
    if (!id) {
      setLoad({ status: 'none' });
      return;
    }
    const result = await fetchBookingPlan(client, id);
    if (!result.ok) {
      // Keep showing the last good screen if a refresh fails.
      setLoad((cur) => (cur.status === 'ready' ? cur : { status: 'error', message: result.error }));
      return;
    }
    versionRef.current = result.plan.state_version;
    planRef.current = result.plan;
    setLoad({ status: 'ready', plan: result.plan });
    const isClosed = result.plan.current_stage === 'cancelled' || result.plan.current_stage === 'expired';
    if (isClosed && result.plan.caller_role !== 'admin') {
      const summary = await fetchClosedBooking(client, id);
      if (summary !== undefined) setClosed(summary);
    } else {
      setClosed(null);
    }
    if (result.plan.caller_role === 'vendor' && !isClosed) {
      const c = await fetchVendorJobCard(client, id);
      setCard(c.ok ? c.card : null);
    }
  }, [requestId]);

  useEffect(() => {
    void refresh();
    const client = authClient() as unknown as SupabaseClient | null;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 20_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    let channel: ReturnType<SupabaseClient['channel']> | null = null;
    if (client && webSupabaseEnabled()) {
      channel = client
        .channel(`booking-plan:${requestId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, (payload) => {
          const row = payload.new as { id?: string; state_version?: number } | undefined;
          if (row?.id && row.id === bookingIdRef.current && row.state_version !== versionRef.current) {
            void refresh();
          }
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'booking_events' }, () => void refresh())
        .subscribe();
    }
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      if (client && channel) void client.removeChannel(channel);
    };
  }, [refresh, requestId, turn]);

  useEffect(() => {
    // A cancelled or expired booking is closed. The request is not 'booked' any more, so the quotes
    // (including a new one after a re-ask) stay in front of the buyer.
    if (load.status === 'ready') {
      const stage = load.plan.current_stage;
      onBooking?.(stage === 'cancelled' || stage === 'expired' ? 'none' : 'booking');
    } else if (load.status === 'none') onBooking?.('none');
  }, [load, onBooking]);

  const run = useCallback(
    async (action: BookingAction, input: ActionInput) => {
      const client = authClient();
      // One at a time: a second tap in the same moment does nothing.
      if (!client || load.status !== 'ready' || running.current) return;
      const plan = load.plan;
      running.current = true;
      setBusy(true);
      setError(null);
      setNotice(null);
      let result;
      if (action.key === 'rate_vendor') {
        // The rating form saved it already; the plan only has to be read again.
        result = { ok: true, message: 'Thank you. Your rating is saved.' } as const;
      } else {
        result = await runBookingAction(client, plan, action, input);
      }
      running.current = false;
      setBusy(false);
      if (result.ok) {
        if ('checkFirst' in result && result.checkFirst) {
          await refresh();
          setCheckout({ bookingId: plan.booking_id });
          return;
        }
        if ('paymentId' in result && result.paymentId) {
          setCheckout({ paymentId: result.paymentId });
          return;
        }
        if ('message' in result && result.message) setNotice(result.message);
        await refresh();
        return;
      }
      setError(result.error);
      // An old screen: show the latest state, change nothing.
      if (result.stale) await refresh();
    },
    [load, refresh],
  );

  /** Keeps the buyer's choice, then makes the invoice for it, or finds the one that is there. */
  const startJob = async (startPct: number): Promise<CheckoutStart> => {
    const client = authClient();
    const plan = planRef.current;
    const pay = plan?.next_action;
    if (!client) return { ok: false, failure: describeCheckoutFailure('not_signed_in') };
    if (!plan || !pay || !['pay_balance', 'pay_service'].includes(pay.key)) {
      return { ok: false, failure: { code: 'payment_not_due', text: 'This payment is not due any more. Close this and check your booking.', action: 'none' } };
    }
    const refused = await chooseSplit(client, plan.booking_id, startPct);
    if (refused) {
      const link = linkProblem(refused);
      if (link?.code === 'link_already_paid') void refresh();
      return { ok: false, failure: describeCheckoutFailure(link ? link.code : 'plan_changed') };
    }
    const result = await runBookingAction(client, plan, pay, { splitChosen: true });
    if (result.ok) return 'paymentId' in result && result.paymentId ? { ok: true, paymentId: result.paymentId } : { ok: false, failure: NO_PAYMENT_FAILURE };
    if (result.stale) void refresh();
    return { ok: false, failure: { code: 'not_started', text: result.error, action: 'continue' } };
  };

  const sheet = (
    <CheckoutFlow
      target={checkout}
      onClose={() => {
        setCheckout(null);
        void refresh();
      }}
      heading="Before you pay"
      start={startJob}
    />
  );

  return (
    <>
      {page()}
      {sheet}
    </>
  );

  function page() {
    if (load.status === 'loading') {
      return (
        <div aria-busy="true" aria-label="Loading booking" className="space-y-3">
          <Skeleton className="h-16 w-full rounded-[1.35rem]" />
          <Skeleton className="h-28 w-full rounded-[1.5rem]" />
        </div>
      );
    }
    if (load.status === 'none') return null;
    if (load.status === 'error') {
      return (
        <div role="alert" className="rounded-[1.5rem] border border-border bg-card p-4 text-sm">
          <p className="font-semibold text-foreground">{load.message}</p>
          <Button type="button" variant="secondary" className="mt-3 min-h-11" onClick={() => void refresh()}>
            Try again
          </Button>
        </div>
      );
    }

    const { plan } = load;
    if (closed) {
      return (
        <div className="space-y-4">
          {plan.caller_role === 'vendor' ? <SupportId id={plan.support_id} /> : null}
          <ClosedBookingCard bookingId={plan.booking_id} closed={closed} onChanged={() => void refresh()} />
          {webSupabaseEnabled() ? <BookingLinksCard plan={plan} /> : null}
          <BookingTimeline plan={plan} vendorName={vendorName} />
        </div>
      );
    }
    return (
      <div className="space-y-4">
        <StageBar plan={plan} />
        <SupportId id={plan.caller_role === 'vendor' ? plan.support_id : (reference ?? plan.support_id)} />
        {plan.viewing && plan.caller_role === 'buyer' ? (
          <p role="note" className="rounded-[1.5rem] border border-orange-500/40 bg-orange-500/10 p-4 text-sm font-semibold text-foreground">
            {RENT_NOTICE}
          </p>
        ) : null}
        {plan.visit_case_open ? (
          <p role="status" className="rounded-[1.5rem] border border-orange-500/40 bg-orange-500/10 p-4 text-sm font-semibold text-foreground">
            AskAlert is reviewing this visit. Nothing was cancelled or refunded. Our team will contact you to check what happened.
          </p>
        ) : null}
        {plan.price_case || plan.refund_awaiting_minor ? (
          <p role="status" className="rounded-[1.5rem] border border-orange-500/40 bg-orange-500/10 p-4 text-sm font-semibold text-foreground">
            {plan.refund_awaiting_minor
              ? plan.caller_role === 'vendor'
                ? 'AskAlert is checking a refund on this booking. Your earnings on it are paused until it is decided.'
                : `Your refund of ${plan.refund_awaiting_words ?? money(plan.refund_awaiting_minor)} is being checked by our team. It goes back to the way you paid.`
              : 'AskAlert is checking this booking. Our team will contact you. Nothing has been refunded yet.'}
          </p>
        ) : null}
        <VisitCard plan={plan} />
        {webSupabaseEnabled() ? <VisitPhotoCard plan={plan} onChanged={() => void refresh()} /> : null}
        <ArrivalCodeCard plan={plan} />
        {showsCheckIn(plan) ? <VendorCheckInCard plan={plan} busy={busy} error={error} onRun={(a, i) => void run(a, i)} /> : null}
        {plan.review ? plan.caller_role === 'vendor' ? <ReviewCard review={plan.review} role={plan.caller_role} /> : <OwnRating bookingId={plan.booking_id} /> : null}
        <NextActionCard plan={plan} busy={busy} error={showsCheckIn(plan) ? null : error} notice={notice} onRun={(a, i) => void run(a, i)} />
        <PayoutPartsCard bookingId={plan.booking_id} version={plan.state_version} />
        <JobTimeCard plan={plan} />
        <JobQuoteCard plan={plan} />
        {plan.caller_role === 'vendor' && card ? <VendorJobCardView plan={plan} card={card} /> : null}
        {webSupabaseEnabled() ? <BookingLinksCard plan={plan} /> : null}
        <BookingTimeline plan={plan} vendorName={vendorName} />
      </div>
    );
  }
}
