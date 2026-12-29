'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Badge, Button, Chip, Input, Skeleton, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { AutopilotControls } from './autopilot-controls';
import { AGENT_MODES_OFF, modeAvailable } from '../../lib/app/agent-modes';
import { useAgentModes } from '../../lib/app/use-agent-modes';
import { CheckoutSheet } from './checkout-sheet';
import { InspectionJourney } from './inspection-journey';
import { BookingPanel } from '../booking/booking-panel';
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
  submitRemoteBuyerReview,
  type BuyerRequestTimeline,
} from '../../lib/app/buyer-remote';
import { useMockStore } from '../../lib/app/mock-store';
import { useConversations } from '../../lib/app/use-conversations';
import { requestChatHref } from '../../lib/app/request-chat';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import type { AppBooking, AppRequest, AppRequestDetail, AppRequestPayload, Quote, RequestStatus } from '../../lib/app/types';
import { usePlanStore } from '../../lib/app/plan-store';
import { chosenQuoteId } from '../../lib/app/awaiting-payment';

const timeline: Array<{ id: RequestStatus; label: string }> = [
  { id: 'searching', label: 'Searching' },
  { id: 'asking', label: 'Asking vendors' },
  { id: 'quotes_ready', label: 'Quotes ready' },
  { id: 'booked', label: 'Booked' },
  { id: 'completed', label: 'Completed' },
];

const AI_TIPS = [
  'Pick the recommended host if dates and budget already fit.',
  'Ask about early check-in before you book — many Lagos hosts can flex.',
  'Compare rating and reason together, not price alone.',
];

function statusIndex(status: RequestStatus) {
  return timeline.findIndex((item) => item.id === status);
}

export function RequestDetailView({ requestId }: { requestId: string }) {
  const { getRequest, refreshRequests } = useMockStore();
  const { consume } = usePlanStore();
  const cached = getRequest(requestId);
  const [remoteRequest, setRemoteRequest] = useState<AppRequest | null>(null);
  const [requestDetail, setRequestDetail] = useState<AppRequestDetail | null>(null);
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
    void getRemoteBuyerRequest(client, requestId).then((result) => {
      if (!cancelled && result.ok) {
        setRemoteRequest(result.request);
      }
    });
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
  const [compare, setCompare] = useState(false);
  const [selected, setSelected] = useState<Quote | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [aiTip, setAiTip] = useState<string | null>(null);
  const [planNotice, setPlanNotice] = useState<string | null>(null);
  const [fulfilmentNotice, setFulfilmentNotice] = useState<string | null>(null);
  const [fulfilmentError, setFulfilmentError] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [fulfilmentBusy, setFulfilmentBusy] = useState(false);
  const [bookingState, setBookingState] = useState<'unknown' | 'none' | 'booking'>('unknown');

  const sortedQuotes = useMemo(() => {
    if (!request) {
      return [];
    }
    return [...request.quotes].sort((a, b) => {
      if (Number(b.recommended) !== Number(a.recommended)) {
        return Number(b.recommended) - Number(a.recommended);
      }
      return a.priceMinor - b.priceMinor;
    });
  }, [request]);

  if (!request) {
    return (
      <div className="p-4">
        <AppHeader title="Request not found" subtitle="That ask is not in this session." />
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-card p-5 text-center">
          <p className="text-sm text-muted-foreground">Start a new ask from Home.</p>
          <Button href="/app" className="mt-4">
            Back home
          </Button>
        </div>
      </div>
    );
  }

  // A mode that is switched off is not named, even on an older request that asked for it.
  const modeLabel =
    request.involvement && modeAvailable(request.involvement, modes) ? involvementLabel(request.involvement) : '';

  if ((request.status === 'asking' || request.status === 'searching') && request.quotes.length === 0) {
    const vendorCount = liveTimeline
      ? liveTimeline.events.filter((e) => e.label?.toLowerCase().includes('ask')).length
      : 0;
    return (
      <div>
        <div className="lg:hidden">
          <AppHeader title={request.title} subtitle="AskAlert is on it." />
        </div>
        <div className="hidden px-0 pb-4 pt-2 lg:block">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">{request.categoryName}</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-foreground">{request.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">AskAlert is on it.</p>
        </div>
        <div className="space-y-4 px-4 pt-5">
          <RequestSummaryCard request={request} detail={requestDetail} />
          <Timeline status={request.status} vendorCount={vendorCount} />
          <SupportId id={requestDetail?.requestRef} />
          <div aria-busy="true" aria-label="Searching for vendors" className="space-y-3">
            <Skeleton className="h-24 w-full rounded-[1.5rem]" />
            <Skeleton className="h-24 w-full rounded-[1.5rem]" />
          </div>
          <p className="text-center text-sm text-muted-foreground">
            {request.status === 'searching'
              ? 'Finding the best vendors for you…'
              : 'Asking verified vendors — quotes will appear here.'}
          </p>
        </div>
      </div>
    );
  }

  const headline = serviceHeadline(
    requestDetail?.services.map((s) => ({ ...s, phrase: quantityPhrase(requestDetail.category.slug, s.slug, s.quantity, s.name) })),
    request.title,
  );
  const booked = bookingState === 'booking' || request.status === 'booked' || request.status === 'completed';
  const chosenId = booked ? chosenQuoteId(request) : null;
  const chosenQuote = chosenId ? (sortedQuotes.find((q) => q.id === chosenId) ?? null) : null;
  const otherQuotes = sortedQuotes.filter((q) => q.id !== chosenId);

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

      <div className="space-y-5 px-4 pt-5 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(17rem,0.7fr)] lg:items-start lg:gap-8 lg:space-y-0 lg:px-0">
        <div className="space-y-5">
        <RequestSummaryCard request={request} detail={requestDetail} />
        {!booked ? <Timeline status={request.status} /> : null}
        {/* A booked request shows it under the booking's own progress bar. */}
        {bookingState !== 'booking' ? <SupportId id={requestDetail?.requestRef} /> : null}

        {webSupabaseEnabled() ? (
          <BookingPanel
            requestId={requestId}
            vendorName={request.booking?.vendorName}
            reference={requestDetail?.requestRef}
            onBooking={setBookingState}
          />
        ) : null}

        {webSupabaseEnabled() && !booked ? <AutopilotControls requestId={requestId} /> : null}

        {webSupabaseEnabled() && request.booking && bookingState === 'none' && request.booking.status !== 'cancelled' ? (
          <JobFulfilmentCard
            booking={request.booking}
            busy={fulfilmentBusy}
            notice={fulfilmentNotice}
            error={fulfilmentError}
            rating={reviewRating}
            comment={reviewComment}
            onRating={setReviewRating}
            onComment={setReviewComment}
            onConfirm={() => {
              const client = authClient();
              if (!client || !request.booking) return;
              setFulfilmentBusy(true);
              setFulfilmentError(null);
              void confirmRemoteBuyerJobDone(client, request.booking.id).then(async (result) => {
                setFulfilmentBusy(false);
                if (!result.ok) {
                  setFulfilmentError(result.error);
                  return;
                }
                setFulfilmentNotice('Thanks — job confirmed.');
                const next = await getRemoteBuyerRequest(client, requestId);
                if (next.ok) setRemoteRequest(next.request);
              });
            }}
            onReview={() => {
              const client = authClient();
              if (!client || !request.booking) return;
              setFulfilmentBusy(true);
              setFulfilmentError(null);
              void submitRemoteBuyerReview(client, {
                bookingId: request.booking.id,
                rating: reviewRating,
                comment: reviewComment,
              }).then(async (result) => {
                setFulfilmentBusy(false);
                if (!result.ok) {
                  setFulfilmentError(result.error);
                  return;
                }
                setFulfilmentNotice('Review saved. Thank you.');
                const next = await getRemoteBuyerRequest(client, requestId);
                if (next.ok) setRemoteRequest(next.request);
              });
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

        {planNotice ? (
          <p className="rounded-2xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-sm font-medium text-navy-950">
            {planNotice}{' '}
            <Link href="/app/plan" className="font-bold underline">
              Your plan
            </Link>
          </p>
        ) : null}

        {aiTip ? (
          <p className="rounded-2xl border border-border/70 bg-card px-3 py-3 text-sm text-foreground">
            <span className="font-bold text-navy-950">AI tip: </span>
            {aiTip}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            onClick={() => {
              void (async () => {
                const entitlement = await consume('ai_suggestion');
                if (entitlement.blocked && entitlement.decision.outcome === 'block') {
                  setPlanNotice(`${entitlement.decision.reason} ${entitlement.decision.nextStep}`);
                  return;
                }
                if (entitlement.decision.outcome === 'warn_at_80') {
                  setPlanNotice(`${entitlement.decision.reason} ${entitlement.decision.nextStep}`);
                } else {
                  setPlanNotice(null);
                }
                const hash = request.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
                const current = aiTip ? AI_TIPS.indexOf(aiTip) : -1;
                const next = (current >= 0 ? current + 1 : hash) % AI_TIPS.length;
                setAiTip(AI_TIPS[next] ?? AI_TIPS[0]!);
              })();
            }}
          >
            Get AI tip
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => {
              void (async () => {
                const entitlement = await consume('send_whatsapp');
                if (entitlement.blocked && entitlement.decision.outcome === 'block') {
                  setPlanNotice(`${entitlement.decision.reason} ${entitlement.decision.nextStep}`);
                  return;
                }
                setPlanNotice(
                  'WhatsApp chat is unlocked on your plan. Keep using in-app chat for now.',
                );
              })();
            }}
          >
            Continue on WhatsApp
          </Button>
        </div>

        {!booked ? <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-foreground">Quotes</h2>
          <Button variant="ghost" onClick={() => setCompare((value) => !value)}>
            {compare ? 'Hide compare' : 'Compare'}
          </Button>
        </div> : null}

        {compare && !booked ? (
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <thead className="bg-card-muted text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Vendor</th>
                  <th className="px-3 py-2">Kind</th>
                  <th className="px-3 py-2">Price</th>
                  <th className="px-3 py-2">Valid</th>
                  <th className="px-3 py-2">Rating</th>
                </tr>
              </thead>
              <tbody>
                {sortedQuotes.map((quote) => (
                  <tr key={quote.id} className="border-t border-border">
                    <td className="px-3 py-3 font-semibold">{quote.vendorAlias}</td>
                    <td className="px-3 py-3 capitalize">
                      {(quote.quoteKind ?? quote.kind ?? 'custom').replace(/_/g, ' ')}
                    </td>
                    <td className="px-3 py-3">{formatNaira(createMoney(quote.priceMinor))}</td>
                    <td className="px-3 py-3 text-xs text-muted-foreground">
                      {quote.validUntil
                        ? new Date(quote.validUntil).toLocaleString('en-NG', {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                    <td className="px-3 py-3">
                      {quote.rating != null ? quote.rating.toFixed(1) : 'New'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {booked ? (
          <>
            {chosenQuote ? (
              <section aria-label="Your quote" className="space-y-2">
                <h2 className="text-sm font-bold text-foreground">Your quote</h2>
                <QuoteCard quote={chosenQuote} disabled chosen onBook={() => undefined} />
              </section>
            ) : null}
            {otherQuotes.length > 0 ? (
              <details className="rounded-[1.5rem] border border-border/70 bg-card p-4">
                <summary className="min-h-11 cursor-pointer text-sm font-bold text-foreground">
                  Other quotes ({otherQuotes.length})
                </summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {otherQuotes.map((quote) => (
                    <QuoteCard key={quote.id} quote={quote} disabled onBook={() => undefined} />
                  ))}
                </div>
              </details>
            ) : null}
          </>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-2">
            {sortedQuotes.map((quote) => (
              <QuoteCard
                key={quote.id}
                quote={quote}
                disabled={false}
                onBook={(q) => {
                  setSelected(q);
                  setCheckoutOpen(true);
                }}
              />
            ))}
          </div>
        )}
        </div>

        <aside className="hidden space-y-4 lg:sticky lg:top-24 lg:block">
          {!booked ? (
          <div className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Checkout summary</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Pick a quote, then confirm your booking.
            </p>
            <Button
              className="mt-4 w-full"
              disabled={!sortedQuotes[0] || request.status === 'booked' || request.status === 'completed'}
              onClick={() => {
                setSelected(sortedQuotes[0] ?? null);
                setCheckoutOpen(true);
              }}
            >
              {request.status === 'booked' || request.status === 'completed' ? 'Already booked' : 'Book best price'}
            </Button>
          </div>
          ) : null}
        </aside>
      </div>

      {checkoutOpen && selected?.kind === 'inspection' ? (
        <div className="px-4 pb-8">
          <InspectionJourney
            requestId={request.id}
            quote={selected}
            onClose={() => setCheckoutOpen(false)}
          />
        </div>
      ) : (
        <CheckoutSheet
          open={checkoutOpen}
          onOpenChange={setCheckoutOpen}
          request={request}
          quote={selected}
        />
      )}
    </div>
  );
}

function JobFulfilmentCard({
  booking,
  busy,
  notice,
  error,
  rating,
  comment,
  onRating,
  onComment,
  onConfirm,
  onReview,
  onClaim,
}: {
  booking: AppBooking;
  busy: boolean;
  notice: string | null;
  error: string | null;
  rating: number;
  comment: string;
  onRating: (value: number) => void;
  onComment: (value: string) => void;
  onConfirm: () => void;
  onReview: () => void;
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
          {formatNaira(createMoney(booking.totalMinor))} · {booking.status.replaceAll('_', ' ')}
          {booking.slotLabel ? ` · ${booking.slotLabel}` : ''}
        </p>
      </div>
      {booking.status === 'paid' || (booking.status === 'completed' && !booking.buyerConfirmedAt) ? (
        <Button className="min-h-11 w-full" loading={busy} onClick={onConfirm}>
          Confirm job done
        </Button>
      ) : null}
      {booking.status === 'completed' && !booking.hasReview ? (
        <div className="space-y-2">
          <Input
            label="Rating (1–5)"
            inputMode="numeric"
            value={String(rating)}
            onChange={(event) => onRating(Math.min(5, Math.max(1, Number(event.target.value) || 1)))}
          />
          <Input label="Comment (optional)" value={comment} onChange={(event) => onComment(event.target.value)} />
          <Button className="min-h-11 w-full" loading={busy} onClick={onReview}>
            Leave a review
          </Button>
        </div>
      ) : null}
      {booking.status === 'completed' && booking.warrantyEndsAt ? (
        <Button variant="secondary" className="min-h-11 w-full" loading={busy} onClick={onClaim}>
          Fault returned
        </Button>
      ) : null}
      {notice ? <p className="text-sm font-medium text-foreground">{notice}</p> : null}
      {error ? <p className="text-sm font-medium text-danger">{error}</p> : null}
    </section>
  );
}

function Timeline({ status, vendorCount }: { status: RequestStatus; vendorCount?: number }) {
  const active = statusIndex(status);
  const labels: Record<string, string> = {
    asking: vendorCount ? `Asking ${vendorCount} vendors` : 'Asking vendors',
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
    const when = [detail.startDate, detail.startTime].filter(Boolean).join(' · ');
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
    const loc = [p.location?.locationSlug, p.location?.stateSlug]
      .filter(Boolean)
      .map((s) => (s as string).replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
      .join(', ');
    if (loc) details.push({ label: 'Location', value: loc });
    const when = [p.startDate, p.startTime].filter(Boolean).join(' · ');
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
            (request.status === 'booked' || request.status === 'completed') && 'bg-green-500/15 text-green-700 dark:text-green-400',
            request.underReview && 'bg-warning/20 text-navy-900 dark:text-surface',
          )}
        >
          {request.underReview ? 'under review' : request.ended ?? request.status.replace('_', ' ')}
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
