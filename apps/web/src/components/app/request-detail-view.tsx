'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, Chip, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { AutopilotControls } from './autopilot-controls';
import { AGENT_MODES_OFF, modeAvailable } from '../../lib/app/agent-modes';
import { useAgentModes } from '../../lib/app/use-agent-modes';
import { CheckoutSheet } from './checkout-sheet';
import { InspectionJourney } from './inspection-journey';
import { BookingPanel } from '../booking/booking-panel';
import { canConfirmJob, jobIsPast, jobStep } from '../../lib/app/confirm-job';
import { CONFIRM_JOB } from '../../lib/wording/confirm-job';
import { SupportId } from './support-id';
import { QuoteCard } from '../booking/quote-card';
import { quantityPhrase } from '@askalert/catalog';
import { involvementLabel, serviceHeadline } from '../../lib/app/booking-plan';
import {
  confirmRemoteBuyerJobDone,
  getRemoteBuyerRequest,
  getRemoteBuyerRequestDetail,
  getRemoteBuyerTimeline,
  muteRemoteBuyerRequest,
  openRemoteWarrantyClaim,
  reopenRemoteBuyerRequest,
  type BuyerRequestTimeline,
} from '../../lib/app/buyer-remote';
import { useNotificationsStore } from '../../lib/app/notifications-store';
import { readRequestNews } from '../../lib/app/request-news';
import { useMockStore } from '../../lib/app/mock-store';
import { useConversations } from '../../lib/app/use-conversations';
import { requestChatHref } from '../../lib/app/request-chat';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import type { AppBooking, AppRequest, AppRequestDetail, AppRequestPayload, Quote, RequestStatus } from '../../lib/app/types';
import { loadBoard, type VendorBoard } from '../../lib/app/vendor-cards';
import { MoreVendors } from '../vendor-card/more-vendors';
import { QuotesBoard } from '../vendor-card/quotes-board';
import { MatchCard } from './match-card';
import { InviteFriendCard } from './plug-parts';
import { RatingForm } from '../vendor-card/rating-form';
import { RequestPhotos } from '../request-flow/request-photos';
import { RequestSent } from '../request-flow/request-sent';
import { chosenQuoteId } from '../../lib/app/awaiting-payment';
import { sendToHref } from '../../lib/app/ask-vendor';
import { againHref } from '../../lib/app/request-again';
import { shortDate } from '../../lib/app/list-cards';
import { scrollToStep } from '../../lib/app/scroll-to-step';

const timeline: Array<{ id: RequestStatus; label: string }> = [
  { id: 'searching', label: 'Searching' },
  { id: 'asking', label: 'Asking vendors' },
  { id: 'quotes_ready', label: 'Quotes ready' },
  { id: 'booked', label: 'Booked' },
  { id: 'completed', label: 'Completed' },
];

function statusIndex(status: RequestStatus) {
  return timeline.findIndex((item) => item.id === status);
}

export function RequestDetailView({ requestId }: { requestId: string }) {
  const { getRequest, refreshRequests } = useMockStore();
  const { refresh: refreshNotices } = useNotificationsStore();
  useEffect(() => {
    void readRequestNews(requestId).then((done) => {
      if (done) void refreshNotices();
    });
  }, [requestId, refreshNotices]);
  const cached = getRequest(requestId);
  const [remoteRequest, setRemoteRequest] = useState<AppRequest | null>(null);
  const [requestDetail, setRequestDetail] = useState<AppRequestDetail | null>(null);
  const [board, setBoard] = useState<VendorBoard | null>(null);
  const [liveTimeline, setLiveTimeline] = useState<BuyerRequestTimeline | null>(null);
  const [timelineBusy, setTimelineBusy] = useState(false);
  const request = remoteRequest ?? cached;
  const modes = useAgentModes() ?? AGENT_MODES_OFF;
  const { conversations } = useConversations('buyer');

  useEffect(() => {
    const client = authClient();
    if (!webSupabaseEnabled() || !client) {
      return;
    }
    let cancelled = false;
    void getRemoteBuyerRequestDetail(client, requestId).then((result) => {
      if (!cancelled && result.ok) {
        setRequestDetail(result.detail);
      }
    });
    void getRemoteBuyerTimeline(client, requestId).then((result) => {
      if (!cancelled && result.ok) {
        setLiveTimeline(result.timeline);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [requestId]);

  useEffect(() => {
    void refreshRequests();
  }, [refreshRequests, requestId]);

  const refreshQuotes = useCallback(async () => {
    const client = authClient();
    if (!webSupabaseEnabled() || !client) return;
    const [next, vendors] = await Promise.all([getRemoteBuyerRequest(client, requestId), loadBoard(requestId)]);
    if (next.ok) setRemoteRequest(next.request);
    if (vendors.ok) setBoard(vendors.data);
  }, [requestId]);
  const settled = request?.status === 'booked' || request?.status === 'completed';
  useEffect(() => {
    void refreshQuotes();
    if (settled) return;
    // New quotes appear by themselves while the page is open and in view.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshQuotes();
    }, 20_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshQuotes();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshQuotes, settled]);
  const [justSent, setJustSent] = useState<{ missed: number } | null>(null);
  useEffect(() => {
    // Shown once: a refresh or a shared link does not celebrate again.
    const query = new URLSearchParams(window.location.search);
    if (query.get('sent') !== '1') return;
    setJustSent({ missed: Math.min(20, Math.max(0, Number(query.get('missed')) || 0)) });
    query.delete('sent');
    query.delete('missed');
    window.history.replaceState(null, '', `${window.location.pathname}?${query.toString()}`);
  }, []);
  const [selected, setSelected] = useState<Quote | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [fulfilmentNotice, setFulfilmentNotice] = useState<string | null>(null);
  const [fulfilmentError, setFulfilmentError] = useState<string | null>(null);
  const [fulfilmentBusy, setFulfilmentBusy] = useState(false);
  const [bookingState, setBookingState] = useState<'unknown' | 'none' | 'booking'>('unknown');
  /** The vendor the server has confirmed as accepted, before the page has caught up. */
  const [acceptedId, setAcceptedId] = useState<string | null>(null);
  /** Goes up to read the booking again at once, instead of waiting for its timer. */
  const [panelTurn, setPanelTurn] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const journeyRef = useRef<HTMLDivElement>(null);
  const goToBooking = useRef(false);
  const visitOpen = checkoutOpen && selected?.kind === 'inspection';
  // A visit opens under the quotes: go down to it.
  useEffect(() => {
    if (visitOpen) scrollToStep(journeyRef.current);
  }, [visitOpen, selected?.id]);
  // Once the booking exists, its next step is at the top of the page: go up to it.
  useEffect(() => {
    if (bookingState !== 'booking' || !goToBooking.current) return;
    goToBooking.current = false;
    setCheckoutOpen(false);
    scrollToStep(panelRef.current);
  }, [bookingState]);
  const lookForBooking = useCallback(() => {
    goToBooking.current = true;
    setPanelTurn((n) => n + 1);
    void refreshQuotes();
  }, [refreshQuotes]);

  if (!request) {
    return (
      <div className="py-4">
        <AppHeader title="We cannot find that request" subtitle="It may have been removed, or it belongs to another account." />
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-card p-5 text-center">
          <p className="text-sm text-muted-foreground">Check your list of requests.</p>
          <Button href="/app/requests/" className="mt-4">
            See my requests
          </Button>
        </div>
      </div>
    );
  }

  // A mode that is switched off is not named, even on an older request that asked for it.
  const modeLabel =
    request.involvement && modeAvailable(request.involvement, modes) ? involvementLabel(request.involvement) : '';

  const headline = serviceHeadline(
    requestDetail?.services.map((s) => ({ ...s, phrase: quantityPhrase(requestDetail.category.slug, s.slug, s.quantity, s.name) })),
    request.title,
  );
  const booked = bookingState === 'booking' || request.status === 'booked' || request.status === 'completed';
  const chosenId = booked ? chosenQuoteId(request) : null;
  const chosenQuote = chosenId ? (request.quotes.find((q) => q.id === chosenId) ?? null) : null;
  const cards = new Map((board?.cards ?? []).map((c) => [c.vendor_id, c]));
  const cardOf = (quote: Quote) => (quote.vendorId ? cards.get(quote.vendorId) : undefined);
  const otherQuotes = request.quotes.filter((q) => q.id !== chosenId);
  /** Ended, or done: it can be sent again. */
  const over = Boolean(request.ended) || request.status === 'completed';

  return (
    <div>
      <div className="lg:hidden">
        <AppHeader
          title={headline}
          subtitle={[request.categoryName, modeLabel].filter(Boolean).join(' · ')}
          action={
            <a
              href={requestChatHref(request, conversations)}
              className="rounded-full border border-surface/20 px-3 py-2 text-xs font-bold text-surface"
            >
              Chat
            </a>
          }
        />
      </div>

      <div className="hidden px-0 pb-4 pt-2 lg:block">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">{request.categoryName}</p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-foreground">{headline}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{modeLabel}</p>
      </div>

      <div className="space-y-5 pt-5 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(17rem,0.7fr)] lg:items-start lg:gap-8 lg:space-y-0">
        <div className="space-y-5">
        {justSent && !booked ? <RequestSent missed={justSent.missed} /> : null}
        <RequestSummaryCard request={request} detail={requestDetail} />
        {over ? <EndedCard request={request} /> : null}
        {!booked ? <Timeline status={request.status} /> : null}
        {webSupabaseEnabled() && !booked && !request.ended ? <MatchCard requestId={requestId} /> : null}
        {/* A booked request shows it under the booking's own progress bar. */}
        {bookingState !== 'booking' ? <SupportId id={requestDetail?.requestRef} /> : null}

        {webSupabaseEnabled() ? (
          <div ref={panelRef} tabIndex={-1} className="scroll-mt-20 focus:outline-none">
            <BookingPanel
              turn={panelTurn}
              requestId={requestId}
              vendorName={request.booking?.vendorName}
              reference={requestDetail?.requestRef}
              onBooking={setBookingState}
            />
          </div>
        ) : null}

        {!booked && !request.ended && board?.direct ? (
          <MoreVendors requestId={requestId} direct={board.direct} onOpened={(at) => { setBoard((now) => (now?.direct ? { ...now, direct: { ...now.direct, opened_at: at } } : now)); void refreshQuotes(); }} />
        ) : null}
        {!booked ? (
          <QuotesBoard
            requestId={requestId}
            quotes={request.quotes}
            board={board}
            onBoard={setBoard}
            selectedId={checkoutOpen || acceptedId ? (acceptedId ?? selected?.id ?? null) : null}
            acceptedId={acceptedId}
            onSelect={(q) => {
              setSelected(q);
              setCheckoutOpen(true);
              // Tapped again while the visit is already open: go back down to it.
              if (visitOpen && selected?.id === q.id) scrollToStep(journeyRef.current);
            }}
          />
        ) : null}
        {webSupabaseEnabled() ? <RequestPhotos requestId={requestId} open={!booked && !request.ended} /> : null}

        {webSupabaseEnabled() && !booked && !request.ended ? <AutopilotControls requestId={requestId} /> : null}

        {webSupabaseEnabled() && request.booking && bookingState === 'none' && request.booking.status !== 'cancelled' ? (
          <JobFulfilmentCard
            booking={request.booking}
            busy={fulfilmentBusy}
            notice={fulfilmentNotice}
            error={fulfilmentError}
            onConfirm={() => {
              const client = authClient();
              if (!client || !request.booking) return;
              setFulfilmentBusy(true);
              setFulfilmentError(null);
              void confirmRemoteBuyerJobDone(client, request.booking).then(async (result) => {
                setFulfilmentBusy(false);
                if (!result.ok) {
                  setFulfilmentError(result.error);
                  return;
                }
                setFulfilmentNotice(CONFIRM_JOB.thanks);
                const next = await getRemoteBuyerRequest(client, requestId);
                if (next.ok) setRemoteRequest(next.request);
              });
            }}
            onRated={() => {
              setFulfilmentNotice('Thank you. Your rating is saved.');
              void refreshQuotes();
            }}
            onClaim={() => {
              const client = authClient();
              if (!client || !request.booking) return;
              setFulfilmentBusy(true);
              setFulfilmentError(null);
              void openRemoteWarrantyClaim(client, {
                bookingId: request.booking.id,
                summary: 'Fault returned within the warranty window for this booking.',
              }).then((result) => {
                setFulfilmentBusy(false);
                if (!result.ok) {
                  setFulfilmentError(result.error);
                  return;
                }
                setFulfilmentNotice('Warranty claim opened. Our team will follow up.');
              });
            }}
          />
        ) : null}

        {liveTimeline && !booked ? (
          <div className="space-y-3 rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
                What is happening now
              </p>
              <p className="mt-1 text-base font-extrabold text-foreground">
                {liveTimeline.now.headline}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{liveTimeline.now.expectation}</p>
              <p className="mt-2 text-sm font-semibold text-foreground">
                Next: {liveTimeline.now.next_action}
              </p>
            </div>
            {liveTimeline.parked ? (
              <Button
                type="button"
                className="min-h-11 w-full"
                loading={timelineBusy}
                onClick={() => {
                  const client = authClient();
                  if (!client) return;
                  setTimelineBusy(true);
                  void reopenRemoteBuyerRequest(client, requestId).then((result) => {
                    setTimelineBusy(false);
                    if (result.ok) {
                      void getRemoteBuyerTimeline(client, requestId).then((next) => {
                        if (next.ok) setLiveTimeline(next.timeline);
                      });
                    }
                  });
                }}
              >
                Reopen this request
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              loading={timelineBusy}
              onClick={() => {
                const client = authClient();
                if (!client) return;
                setTimelineBusy(true);
                void muteRemoteBuyerRequest(client, requestId, !liveTimeline.muted).then(
                  (result) => {
                    setTimelineBusy(false);
                    if (result.ok) {
                      void getRemoteBuyerTimeline(client, requestId).then((next) => {
                        if (next.ok) setLiveTimeline(next.timeline);
                      });
                    }
                  },
                );
              }}
            >
              {liveTimeline.muted ? 'Unmute updates' : 'Mute this request'}
            </Button>
            <ol className="space-y-2 border-t border-border/60 pt-3">
              {liveTimeline.events.slice(-8).map((entry) => (
                <li key={entry.id} className="flex items-start justify-between gap-3 text-sm">
                  <span className="font-medium text-foreground">{entry.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {new Date(entry.created_at).toLocaleString('en-NG', {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        {booked ? (
          <>
            {chosenQuote ? (
              <section aria-label="Your quote" className="space-y-2">
                <h2 className="text-sm font-bold text-foreground">Your quote</h2>
                <QuoteCard quote={chosenQuote} vendor={cardOf(chosenQuote)} disabled={Boolean(request.ended)} disabledLabel="No longer available" />
              </section>
            ) : null}
            {otherQuotes.length > 0 ? (
              <details className="rounded-[1.5rem] border border-border/70 bg-card p-4">
                <summary className="min-h-11 cursor-pointer text-sm font-bold text-foreground">
                  {request.ended ? 'Quotes you had' : 'Other quotes'} ({otherQuotes.length})
                </summary>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {otherQuotes.map((quote) => (
                    <QuoteCard key={quote.id} quote={quote} vendor={cardOf(quote)} disabled disabledLabel={request.ended ? 'No longer available' : undefined} />
                  ))}
                </div>
              </details>
            ) : null}
          </>
        ) : null}
        </div>

        <aside className="hidden space-y-4 lg:sticky lg:top-24 lg:block">
          {!booked ? (
          <div className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-orange-text">What happens next</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-sm text-muted-foreground">
              <li>Look at each vendor&apos;s work, ratings and price.</li>
              <li>Chat first if you have a question.</li>
              <li>Select one. You see the full cost before you pay.</li>
            </ol>
          </div>
          ) : null}
        </aside>
      </div>

      {visitOpen && selected ? (
        <div ref={journeyRef} tabIndex={-1} className="scroll-mt-20 pb-8 pt-5 focus:outline-none">
          <InspectionJourney
            requestId={request.id}
            quote={selected}
            onAccepted={() => {
              setAcceptedId(selected.id);
              lookForBooking();
              scrollToStep(journeyRef.current);
            }}
            onClose={() => setCheckoutOpen(false)}
          />
        </div>
      ) : (
        <CheckoutSheet
          open={checkoutOpen}
          onOpenChange={(open) => {
            setCheckoutOpen(open);
            // Closed: if it was booked before the payment page opened, the pay step is at the top.
            if (!open) lookForBooking();
          }}
          request={request}
          quote={selected}
        />
      )}
    </div>
  );
}

/** What to do with a request that is over: send it once more, or ask a vendor already saved. */
function EndedCard({ request }: { request: AppRequest }) {
  const words = request.ended === 'expired'
    ? { title: 'This request has ended', body: 'It ran out of time, so its quotes can no longer be chosen.' }
    : request.ended
      ? { title: request.ended === 'refunded' ? 'Cancelled, with a full refund' : 'This request was cancelled', body: 'Its quotes can no longer be chosen.' }
      : { title: 'Need this again?', body: 'We kept the details. You only pick a new date.' };
  return (
    <section aria-label={words.title} className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <p className="text-base font-extrabold text-foreground">{words.title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{words.body}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button href={againHref(request.id)} className="min-h-11">Send it again</Button>
        <Button href={sendToHref(request.id)} variant="secondary" className="min-h-11">Ask a saved vendor</Button>
      </div>
    </section>
  );
}

function JobFulfilmentCard({
  booking,
  busy,
  notice,
  error,
  onConfirm,
  onRated,
  onClaim,
}: {
  booking: AppBooking;
  busy: boolean;
  notice: string | null;
  error: string | null;
  onConfirm: () => void;
  onRated: () => void;
  onClaim: () => void;
}) {
  const paidOrDone = booking.status === 'paid' || booking.status === 'completed';
  if (!paidOrDone) {
    return (
      <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Booking</p>
        <p className="mt-1 text-base font-extrabold">{booking.vendorName}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatNaira(createMoney(booking.totalMinor))} · awaiting payment
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm space-y-3">
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Job</p>
        <p className="mt-1 text-base font-extrabold">{booking.vendorName}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatNaira(createMoney(booking.totalMinor))} · {jobStep(booking).replaceAll('_', ' ')}
          {booking.slotLabel ? ` · ${booking.slotLabel}` : ''}
        </p>
      </div>
      {canConfirmJob(booking) ? (
        <Button className="min-h-11 w-full" loading={busy} onClick={onConfirm}>
          {CONFIRM_JOB.button}
        </Button>
      ) : null}
      {booking.status === 'completed' && !booking.hasReview ? (
        <RatingForm target={{ bookingId: booking.id }} onSaved={onRated} />
      ) : null}
      {booking.status === 'completed' && booking.warrantyEndsAt ? (
        <Button variant="secondary" className="min-h-11 w-full" loading={busy} onClick={onClaim}>
          Fault returned
        </Button>
      ) : null}
      {notice ? <p className="text-sm font-medium text-foreground">{notice}</p> : null}
      {error ? <p className="text-sm font-medium text-danger">{error}</p> : null}
      {/* One at a time: the first asks after the job is confirmed, the second only once a rating is saved. */}
      {booking.hasReview ? <InviteFriendCard key="rating" moment="rating" ready /> : <InviteFriendCard key="job" moment="job" ready={jobIsPast(booking)} />}
    </section>
  );
}

function Timeline({ status }: { status: RequestStatus }) {
  const active = statusIndex(status);
  const labels: Record<string, string> = {
    asking: 'Asking vendors',
  };
  return (
    <ol className="grid grid-cols-5 gap-2 rounded-[1.35rem] border border-border/60 bg-card p-3 shadow-sm">
      {timeline.map((item, index) => {
        const done = index <= active;
        const current = index === active;
        return (
          <li key={item.id} className="text-center">
            <div
              className={cn(
                'mx-auto mb-2 h-1.5 rounded-full transition',
                done ? 'bg-orange-500' : 'bg-border',
                current && 'shadow-[0_0_12px_var(--glow-orange)]',
              )}
            />
            <p
              className={cn(
                'text-[10px] font-semibold leading-tight',
                done ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {labels[item.id] ?? item.label}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function formatBudget(payload: AppRequestPayload): string | null {
  const { budgetMinMinor, budgetMaxMinor } = payload;
  if (!budgetMinMinor && !budgetMaxMinor) return null;
  const fmt = (v: number) =>
    new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(
      v / 100,
    );
  if (budgetMinMinor && budgetMaxMinor) return `${fmt(budgetMinMinor)} – ${fmt(budgetMaxMinor)}`;
  if (budgetMaxMinor) return `Up to ${fmt(budgetMaxMinor)}`;
  return `From ${fmt(budgetMinMinor!)}`;
}

function RequestSummaryCard({ request, detail }: { request: AppRequest; detail?: AppRequestDetail | null }) {
  const p = request.payload;
  const details: Array<{ label: string; value: string }> = [];

  if (detail && detail.services.length > 0) {
    const names = detail.services.map((s) => quantityPhrase(detail.category.slug, s.slug, s.quantity, s.name));
    details.push({ label: names.length === 1 ? 'Service' : 'Services', value: names.join(', ') });
  } else {
    const service = p?.items[0]?.serviceName ?? p?.typeName ?? null;
    if (service) details.push({ label: 'Service', value: service });
    const qty = p?.items[0]?.quantity;
    if (qty && qty > 1) details.push({ label: 'Quantity', value: String(qty) });
  }

  if (detail) {
    if (detail.location.areaName) details.push({ label: 'Location', value: detail.location.areaName });
    const when = [shortDate(detail.startDate), detail.startTime].filter(Boolean).join(' · ');
    if (when) details.push({ label: 'When', value: when });
    const fmt = (v: number) =>
      new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(v / 100);
    const budget =
      detail.budgetMinMinor && detail.budgetMaxMinor
        ? `${fmt(detail.budgetMinMinor)} – ${fmt(detail.budgetMaxMinor)}`
        : detail.budgetMaxMinor
        ? `Up to ${fmt(detail.budgetMaxMinor)}`
        : detail.budgetMinMinor
        ? `From ${fmt(detail.budgetMinMinor)}`
        : null;
    if (budget) details.push({ label: 'Budget', value: budget });
    if (detail.notes) details.push({ label: 'Notes', value: detail.notes });
  } else if (p) {
    const loc = [p.location?.locationSlug?.replace(/^[a-z-]+:/, ''), p.location?.stateSlug]
      .filter(Boolean)
      .map((s) => (s as string).replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
      .join(', ');
    if (loc) details.push({ label: 'Location', value: loc });
    const when = [shortDate(p.startDate), p.startTime].filter(Boolean).join(' · ');
    if (when) details.push({ label: 'When', value: when });
    const budget = formatBudget(p);
    if (budget) details.push({ label: 'Budget', value: budget });
    const notes = typeof request.answers?.notes === 'string' ? request.answers.notes : null;
    if (notes) details.push({ label: 'Notes', value: notes });
  } else if (request.answers) {
    const loc = request.answers.location ?? request.answers.area;
    if (typeof loc === 'string' && loc) details.push({ label: 'Location', value: loc });
    const when = request.answers.date ?? request.answers.when;
    if (typeof when === 'string' && when) details.push({ label: 'When', value: when });
    const notes = typeof request.answers.notes === 'string' ? request.answers.notes : null;
    if (notes) details.push({ label: 'Notes', value: notes });
  }

  // Breadcrumb: "Home Care > House > Laundry" using server-resolved names when available.
  const breadcrumb = detail
    ? [detail.category.name, detail.type?.name, detail.services[0]?.name]
        .filter(Boolean)
        .join(' › ')
    : request.categoryName;

  const displayTitle = detail?.title ?? request.title;

  return (
    <section className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">{breadcrumb}</p>
          <p className="mt-1 text-base font-extrabold text-foreground">{displayTitle}</p>
        </div>
        <Chip
          className={cn(
            'shrink-0 capitalize',
            !request.ended && (request.status === 'booked' || request.status === 'completed') && 'bg-green-500/15 text-green-700 dark:text-green-400',
            request.underReview && 'bg-warning/20 text-navy-900 dark:text-surface',
          )}
        >
          {request.underReview ? 'under review' : request.ended === 'expired' ? 'ended' : request.ended ?? request.status.replace('_', ' ')}
        </Chip>
      </div>
      {details.length > 0 ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border/60 pt-3">
          {details.map((d) => (
            <div key={d.label}>
              <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{d.label}</dt>
              <dd className="mt-0.5 text-sm font-semibold text-foreground">{d.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
