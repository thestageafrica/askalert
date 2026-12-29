'use client';

import { humanize } from '../../lib/app/humanize';
import { useEffect, useMemo, useState } from 'react';
import { Button, Input, cn } from '@askalert/ui';
import { createMoney, formatNaira, formatNairaInput, parseNairaInput } from '@askalert/payments/browser';
import type { VendorLead, VendorQuote, VendorQuoteKind } from '../../lib/vendor/types';
import { useVendorStore } from '../../lib/vendor/vendor-store';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import {
  declineRemoteVendorLead,
  getRemoteVendorLead,
  reviseRemoteVendorQuote,
  sendRemoteVendorQuote,
  withdrawRemoteVendorQuote,
} from '../../lib/vendor/vendor-quotes-remote';
import { formatExpiryCountdown, rateCardPriceForLead, resolveLead } from '../../lib/vendor/vendor-desk';
import { vendorAskQuestion } from '../../lib/app/conversation-remote';
import { navigateStatic, vendorChatHref } from '../../lib/app/static-nav';
import { QuoteComposer } from '../booking/quote-composer';
import { PayoutPreviewCard } from '../booking/payout-parts';
import {
  DEFAULT_VALID_HOURS,
  inspectionBreakdown,
  jobPriceBreakdown,
  quoteTerms,
  readBreakdownLines,
  type QuoteSubmission,
} from '../../lib/app/quote-lines';
import { appLimit } from '../../lib/app/app-limits';
import { placeName } from '../../lib/app/list-cards';
import { LeadSummaryCard } from './lead-summary-card';
import { LeadBriefCard } from './lead-brief-card';
import { ProgressSteps } from '../app/list-card';
import { LEAD_STEPS, leadStep } from '../../lib/app/list-cards';
import { LeadBookingCard } from './lead-booking-card';
import { SupportId } from '../app/support-id';
import { openLeadChat } from '../../lib/app/booking-links-remote';
import { LeadPriceNote } from './lead-price-note';
import { QuoteSent, type SentKind } from './quote-sent';

type QuoteMode = 'send' | 'rate_card' | 'inspection_offer' | null;

const OPEN_QUOTE = ['sent', 'viewed', 'countered', 'accepted'];

export function LeadDetailPanel({
  lead,
  onAskStatus,
}: {
  lead: VendorLead;
  onAskStatus: (message: string) => void;
}) {
  const { draft, bookings, setLeadStatus, upsertLead, refreshDesk, usingMockFallback, profileId } =
    useVendorStore();
  const [loaded, setDetail] = useState<VendorLead>(lead);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [mode, setMode] = useState<QuoteMode>(null);
  const [quoteMinor, setQuoteMinor] = useState(0);
  const [note, setNote] = useState('');
  const [visitLocal, setVisitLocal] = useState('');
  const [declineReason, setDeclineReason] = useState('');
  const [showDecline, setShowDecline] = useState(false);
  const [showAsk, setShowAsk] = useState(false);
  const [askBody, setAskBody] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [sentNow, setSentNow] = useState<{ kind: SentKind; amountMinor: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // The fetched lead knows nothing about the booking, so it is resolved here the same way as the list.
  const detail = useMemo(() => resolveLead(loaded, bookings, nowMs), [loaded, bookings, nowMs]);
  const waiting = ['new', 'quoted', 'questioned'].includes(detail.status);
  const finished = Boolean(detail.closed);
  const rateCard = useMemo(() => rateCardPriceForLead(draft, detail), [draft, detail]);
  // One job price and one inspection offer can be open at the same time.
  const openQuotes = (detail.quotes ?? []).filter((quote) => OPEN_QUOTE.includes(quote.status));
  // The list view carries only a short active quote; it is widened here so old leads still show.
  const shortActive: VendorQuote | null = detail.activeQuote
    ? { ...detail.activeQuote, breakdown: {}, message: '', revision: 1, createdByChannel: 'app', createdAt: '', revisions: [] }
    : null;
  const jobQuote = openQuotes.find((quote) => quote.kind !== 'inspection_offer') ??
    (shortActive && shortActive.kind !== 'inspection_offer' ? shortActive : null);
  const inspectionOffer = openQuotes.find((quote) => quote.kind === 'inspection_offer') ??
    (shortActive && shortActive.kind === 'inspection_offer' ? shortActive : null);
  const activeQuote = jobQuote ?? inspectionOffer;
  const editable = (quote: { status: string } | null) => quote !== null && ['sent', 'viewed', 'countered'].includes(quote.status);
  const progressStep = leadStep(detail.status, detail.closed);
  const expiry = formatExpiryCountdown(detail.expiresAt, nowMs);
  const quoteHistory = detail.quotes ?? [];
  const canQuote =
    !finished &&
    detail.status !== 'declined' &&
    detail.status !== 'accepted' &&
    detail.status !== 'booked' &&
    !(jobQuote && jobQuote.status === 'accepted');

  // Opening a different lead starts a clean form. A refresh of the same lead must never wipe what the
  // vendor is typing, so this runs only when the lead id changes.
  useEffect(() => {
    setMessage(null);
    setSentNow(null);
    setMode(null);
    setShowDecline(false);
    setShowAsk(false);
    setAskBody('');
    setNote('');
    setDeclineReason('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id]);

  // New data about the same lead (the desk refreshes every 45 seconds) updates what is shown, not the form.
  useEffect(() => {
    setDetail(lead);
  }, [lead]);

  // The suggested price follows the rate card only while no quote form is open.
  useEffect(() => {
    if (mode !== null) {
      return;
    }
    const priced = rateCardPriceForLead(draft, lead);
    setQuoteMinor(priced?.amountMinor ?? 0);
  }, [draft, lead, mode]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!webSupabaseEnabled()) {
      return;
    }
    const client = authClient();
    if (!client) {
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    void getRemoteVendorLead(client, lead.id).then((result) => {
      if (cancelled) {
        return;
      }
      setLoadingDetail(false);
      if (result.ok) {
        setDetail(result.lead);
        upsertLead(result.lead);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lead.id, upsertLead]);

  const applyLocalQuote = (amountMinor: number, kind: VendorQuoteKind, quoteId?: string) => {
    const next: VendorLead = {
      ...detail,
      status: 'quoted',
      unread: false,
      updatedAt: new Date().toISOString(),
      activeQuote: {
        id: quoteId ?? detail.activeQuote?.id ?? `local_${detail.id}`,
        status: 'sent',
        amountMinor,
        kind,
        validUntil: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      },
    };
    setDetail(next);
    upsertLead(next);
    setLeadStatus(detail.id, 'quoted');
  };

  const refreshLead = async () => {
    await refreshDesk();
    const client = authClient();
    if (client) {
      const refreshed = await getRemoteVendorLead(client, detail.id);
      if (refreshed.ok) {
        setDetail(refreshed.lead);
        upsertLead(refreshed.lead);
      }
    }
  };

  /** Send quote and Rate-card quote: a new job price, or a revision of the one already open. */
  const submitJobPrice = async (kind: 'custom' | 'rate_card', submission: QuoteSubmission) => {
    const amountMinor = submission.items.reduce((sum, item) => sum + item.amount_minor, 0);
    const lowest = appLimit('min_vendor_price') ?? 1;
    if (amountMinor < lowest) {
      setMessage(`Enter a valid amount (at least ${formatNaira(createMoney(lowest))}).`);
      return;
    }
    const revising = jobQuote !== null && editable(jobQuote);
    const breakdown = {
      ...(revising && jobQuote ? quoteTerms(jobQuote.breakdown) : {}),
      ...jobPriceBreakdown(submission.items, submission.validHours),
    };
    setBusy(true);
    setMessage(null);
    const client = authClient();
    if (webSupabaseEnabled() && client) {
      const result =
        revising && jobQuote
          ? await reviseRemoteVendorQuote(client, { quoteId: jobQuote.id, amountMinor, breakdown, message: submission.note })
          : await sendRemoteVendorQuote(client, {
              leadId: detail.id,
              kind,
              amountMinor,
              breakdown,
              message: submission.note,
              validHours: submission.validHours,
              channel: 'app',
            });
      if (!result.ok) {
        setBusy(false);
        setMessage(result.error);
        return;
      }
      await refreshLead();
    } else {
      applyLocalQuote(amountMinor, kind, jobQuote?.id);
    }
    setBusy(false);
    setMode(null);
    setSentNow({ kind: revising ? 'price_updated' : 'price', amountMinor });
  };

  /** Inspection offer: the visit fee and a visit time. Separate from the job price. */
  const submitInspection = async () => {
    const at = visitLocal ? new Date(visitLocal) : null;
    if (!at || Number.isNaN(at.getTime())) {
      setMessage('Choose the date and time of the inspection visit.');
      return;
    }
    if (at.getTime() <= Date.now()) {
      setMessage('The visit time must be in the future.');
      return;
    }
    if (quoteMinor < 0) {
      setMessage('Inspection fee cannot be negative.');
      return;
    }
    const revising = inspectionOffer !== null && editable(inspectionOffer);
    const breakdown = inspectionBreakdown(at.toISOString(), DEFAULT_VALID_HOURS);
    setBusy(true);
    setMessage(null);
    const client = authClient();
    if (webSupabaseEnabled() && client) {
      const result =
        revising && inspectionOffer
          ? await reviseRemoteVendorQuote(client, { quoteId: inspectionOffer.id, amountMinor: quoteMinor, breakdown, message: note })
          : await sendRemoteVendorQuote(client, {
              leadId: detail.id,
              kind: 'inspection_offer',
              amountMinor: quoteMinor,
              breakdown,
              message: note,
              validHours: DEFAULT_VALID_HOURS,
              channel: 'app',
            });
      if (!result.ok) {
        setBusy(false);
        setMessage(result.error);
        return;
      }
      await refreshLead();
    } else {
      applyLocalQuote(quoteMinor, 'inspection_offer', inspectionOffer?.id);
    }
    setBusy(false);
    setMode(null);
    setSentNow({ kind: 'visit', amountMinor: quoteMinor });
  };

  const onWithdraw = async (target: { id: string }) => {
    setBusy(true);
    const client = authClient();
    if (webSupabaseEnabled() && client) {
      const result = await withdrawRemoteVendorQuote(client, target.id);
      if (!result.ok) {
        setBusy(false);
        setMessage(result.error);
        return;
      }
      await refreshDesk();
      if ([jobQuote, inspectionOffer].some((quote) => quote && quote.id !== target.id && editable(quote))) {
        await refreshLead();
        setBusy(false);
        setMessage('Quote withdrawn.');
        return;
      }
    }
    const next: VendorLead = {
      ...detail,
      status: 'new',
      activeQuote: null,
      updatedAt: new Date().toISOString(),
    };
    setDetail(next);
    upsertLead(next);
    setLeadStatus(detail.id, 'new');
    setBusy(false);
    setMessage('Quote withdrawn. Lead is open again.');
  };

  const onDecline = async () => {
    if (!declineReason.trim()) {
      setMessage('Add a short reason for declining.');
      return;
    }
    setBusy(true);
    const client = authClient();
    if (webSupabaseEnabled() && client) {
      const result = await declineRemoteVendorLead(client, detail.id, declineReason.trim());
      if (!result.ok) {
        setBusy(false);
        setMessage(result.error);
        return;
      }
      await refreshDesk();
    }
    setLeadStatus(detail.id, 'declined');
    setDetail({ ...detail, status: 'declined', unread: false });
    setBusy(false);
    setShowDecline(false);
    setMessage('Lead declined.');
  };

  return (
    <section
      className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm"
      aria-labelledby={`lead-detail-${detail.id}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
            {detail.categoryName}
          </p>
          <h2 id={`lead-detail-${detail.id}`} className="mt-1 text-xl font-extrabold tracking-tight">
            {detail.title}
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusPill label={detail.underReview ? 'under review' : (detail.closed ?? detail.status).replace('_', ' ')} />
          {waiting && activeQuote ? <StatusPill label={`Quote ${humanize(activeQuote.status).toLowerCase()}`} tone="quote" /> : null}
          {waiting && expiry ? <StatusPill label={expiry} tone="muted" /> : null}
        </div>
      </div>

      {usingMockFallback ? (
        <p className="mt-3 rounded-xl border border-dashed border-orange-500/40 bg-orange-500/10 px-3 py-2 text-xs font-semibold text-foreground">
          Demo mode — Supabase is off. Quotes stay on this device only.
        </p>
      ) : null}

      <div className="mt-4 space-y-3">
        {progressStep === null ? null : (
          <div className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm">
            <ProgressSteps label="Lead progress" steps={LEAD_STEPS} current={progressStep} />
          </div>
        )}
        <SupportId id={detail.publicRef} />
        {detail.brief ? <LeadBriefCard brief={detail.brief} /> : null}
        <LeadSummaryCard summary={detail.summary} fallbackTitle={detail.title} />
      </div>

      <LeadBookingCard
        leadId={detail.id}
        accepted={finished || detail.status === 'accepted' || detail.status === 'booked' || detail.activeQuote?.status === 'accepted'}
      />

      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <Meta label="Area" value={placeName(detail.area) ?? detail.area} />
        <Meta label="Buyer" value={detail.buyerAlias ?? 'Buyer'} />
        <Meta
          label="Deadline"
          value={detail.deadline ? new Date(detail.deadline).toLocaleString('en-NG') : 'Not set'}
        />
      </dl>

      {detail.photos && detail.photos.length > 0 ? (
        <div className="mt-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Photos</p>
          <ul className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {detail.photos.map((photo) => (
              <li key={photo.url} className="shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.url}
                  alt={photo.label ?? 'Lead photo'}
                  className="h-20 w-28 rounded-xl object-cover"
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {detail.transcript ? (
        <div className="mt-4 rounded-xl border border-border/60 bg-card-muted/40 px-3 py-2">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Transcript</p>
          <p className="mt-1 text-sm text-foreground">{detail.transcript}</p>
        </div>
      ) : null}

      {loadingDetail ? (
        <p className="mt-3 text-xs text-muted-foreground" aria-live="polite">
          Loading quote history…
        </p>
      ) : null}

      {[jobQuote, inspectionOffer].map((quote) =>
        quote ? (
          <div key={quote.id} className="mt-5 rounded-2xl border border-orange-500/30 bg-orange-500/10 px-4 py-3">
            <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
              {quote.kind === 'inspection_offer' ? 'Inspection offer' : 'Job price quote'}
              {quote.revision > 1 ? ` · updated (r${quote.revision})` : ''}
            </p>
            <p className="mt-1 text-lg font-extrabold text-foreground">{formatNaira(createMoney(quote.amountMinor))}</p>
            {readBreakdownLines(quote.breakdown).length > 1 ? (
              <ul className="mt-1 text-sm text-foreground">
                {readBreakdownLines(quote.breakdown).map((line, index) => (
                  <li key={`${line.name}-${index}`} className="flex justify-between gap-3">
                    <span className="min-w-0 break-words">{line.name}</span>
                    <span className="shrink-0 tabular-nums">{formatNaira(createMoney(line.amount_minor))}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="mt-1 text-xs text-muted-foreground">
              {humanize(quote.status)}
              {quote.validUntil ? ` · valid until ${new Date(quote.validUntil).toLocaleString('en-NG')}` : ''}
            </p>
          </div>
        ) : null,
      )}

      {quoteHistory.length > 0 ? (
        <div className="mt-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Quote history
          </p>
          <ul className="mt-2 space-y-2">
            {quoteHistory.map((quote) => (
              <li key={quote.id} className="rounded-xl border border-border/60 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold">
                    {formatNaira(createMoney(quote.amountMinor))}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {humanize(quote.kind)} · r{quote.revision} · {humanize(quote.status)}
                  </span>
                </div>
                {quote.revisions.length > 0 ? (
                  <ul className="mt-2 space-y-1 border-t border-border/50 pt-2 text-xs text-muted-foreground">
                    {quote.revisions.map((revision) => (
                      <li key={`${quote.id}-${revision.revision}`}>
                        Rev {revision.revision}: {formatNaira(createMoney(revision.amountMinor))}
                        {revision.message ? ` · ${revision.message}` : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {sentNow && mode === null ? <QuoteSent kind={sentNow.kind} amount={formatNaira(createMoney(sentNow.amountMinor))} chatId={detail.chatId} onClose={() => setSentNow(null)} /> : null}

      {message ? (
        <p className="mt-4 text-sm font-medium text-foreground" role="status">
          {message}
        </p>
      ) : null}

      <LeadPriceNote key={detail.id} leadId={detail.id} />

      {mode === 'send' || mode === 'rate_card' ? (
        <div className="mt-4 rounded-2xl border border-border/60 p-3">
          <p className="mb-3 text-sm font-extrabold">{mode === 'rate_card' ? 'Rate-card quote' : 'Send quote'}</p>
          <QuoteComposer
            key={mode}
            initialItems={
              mode === 'rate_card' && rateCard
                ? [{ name: 'Rate card price', amount_minor: rateCard.amountMinor }]
                : jobQuote
                  ? readBreakdownLines(jobQuote.breakdown).length > 0
                    ? readBreakdownLines(jobQuote.breakdown)
                    : [{ name: 'Job price', amount_minor: jobQuote.amountMinor }]
                  : null
            }
            initialNote={jobQuote?.message ?? ''}
            initialValidHours={Number(jobQuote?.breakdown?.validHours) > 0 ? Number(jobQuote?.breakdown?.validHours) : DEFAULT_VALID_HOURS}
            showValidity
            submitLabel={editable(jobQuote) ? 'Update quote' : 'Send quote'}
            busy={busy}
            underTotal={(totalMinor) => <PayoutPreviewCard target={{ category: detail.categorySlug }} priceMinor={totalMinor} />}
            onSubmit={(submission) => void submitJobPrice(mode === 'rate_card' ? 'rate_card' : 'custom', submission)}
            onCancel={() => setMode(null)}
          />
        </div>
      ) : null}

      {mode === 'inspection_offer' ? (
        <div className="mt-4 space-y-3 rounded-2xl border border-border/60 p-3">
          <p className="text-sm font-extrabold">Inspection offer</p>
          <Input
            label="Inspection fee (₦)"
            value={formatNairaInput(quoteMinor)}
            onChange={(event) => setQuoteMinor(parseNairaInput(event.target.value) || 0)}
          />
          <Input
            label="Inspection date and time"
            type="datetime-local"
            value={visitLocal}
            onChange={(event) => setVisitLocal(event.target.value)}
          />
          <Input label="Note to buyer" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional" />
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" disabled={busy} onClick={() => void submitInspection()}>
              {editable(inspectionOffer) ? 'Update inspection offer' : 'Send inspection offer'}
            </Button>
            <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {showDecline ? (
        <div className="mt-4 space-y-3">
          <Input
            label="Reason for declining"
            value={declineReason}
            onChange={(event) => setDeclineReason(event.target.value)}
            placeholder="e.g. Outside my service area"
          />
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void onDecline()}>
              Confirm decline
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setShowDecline(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {!mode && !showDecline ? (
        <div className="mt-5 space-y-3">
          {rateCard ? (
            <div className="rounded-xl border border-border/60 px-3 py-2 text-sm">
              <p className="font-semibold text-foreground">
                Rate card: {formatNaira(createMoney(rateCard.amountMinor))}
              </p>
              <p className="text-xs text-muted-foreground">Computed from your active rate card.</p>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {canQuote ? (
              <>
                <Button
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => {
                    setMessage(null);
                    setMode('send');
                  }}
                >
                  Send quote
                </Button>
                <Button
                  variant="secondary"
                  className="min-h-11"
                  disabled={busy || !rateCard}
                  onClick={() => {
                    setMessage(null);
                    setMode('rate_card');
                  }}
                >
                  Rate-card quote
                </Button>
                <Button
                  variant="secondary"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => {
                    setMessage(null);
                    setQuoteMinor(inspectionOffer ? inspectionOffer.amountMinor : 5_000_00);
                    // Start from the time the buyer asked for; the vendor can change it.
                    const { inspectionDate, inspectionTime } = detail.brief ?? {};
                    if (!visitLocal && inspectionDate && inspectionTime) setVisitLocal(`${inspectionDate}T${inspectionTime}`);
                    setMode('inspection_offer');
                  }}
                >
                  Inspection offer
                </Button>
              </>
            ) : null}

            {jobQuote && editable(jobQuote) ? (
              <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void onWithdraw(jobQuote)}>
                Withdraw quote
              </Button>
            ) : null}
            {inspectionOffer && editable(inspectionOffer) ? (
              <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void onWithdraw(inspectionOffer)}>
                Withdraw inspection offer
              </Button>
            ) : null}

            {!finished &&
            detail.status !== 'declined' &&
            detail.status !== 'accepted' &&
            detail.status !== 'booked' ? (
              <Button variant="ghost" disabled={busy} onClick={() => setShowDecline(true)}>
                Decline
              </Button>
            ) : null}

            {detail.chatId ? (
              <Button href={vendorChatHref(detail.chatId)} variant="secondary" className="min-h-11">
                Open chat
              </Button>
            ) : (
              <>
                {webSupabaseEnabled() ? (
                  <Button
                    variant="secondary"
                    className="min-h-11"
                    disabled={busy}
                    onClick={() => {
                      const client = authClient();
                      if (!client) return;
                      void openLeadChat(client, detail.id).then((id) => {
                        if (id) navigateStatic(vendorChatHref(id));
                        else onAskStatus('Could not open the chat. Please try again.');
                      });
                    }}
                  >
                    Open chat
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setShowAsk(true);
                    setShowDecline(false);
                    setMode(null);
                  }}
                >
                  Ask a question
                </Button>
              </>
            )}
            {detail.chatId ? (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setShowAsk(true);
                  setShowDecline(false);
                  setMode(null);
                }}
              >
                Ask another question
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {showAsk ? (
        <div className="mt-4 space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4">
          <p className="text-sm font-extrabold text-foreground">Ask the buyer</p>
          <p className="text-xs text-muted-foreground">
            We hide phone numbers and emails. Keep it short.
          </p>
          <Input
            value={askBody}
            onChange={(event) => setAskBody(event.target.value)}
            placeholder="What do you need to know?"
            className="min-h-11"
            disabled={busy}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              className="min-h-11"
              disabled={busy || !askBody.trim()}
              onClick={() => {
                void (async () => {
                  const requestId = detail.requestId;
                  if (!requestId) {
                    onAskStatus('This lead is missing a request id.');
                    return;
                  }
                  if (!webSupabaseEnabled() || usingMockFallback) {
                    setLeadStatus(detail.id, 'questioned');
                    upsertLead({ ...detail, status: 'questioned' });
                    onAskStatus('Demo mode — question saved on this device only.');
                    setShowAsk(false);
                    setAskBody('');
                    return;
                  }
                  if (!profileId) {
                    onAskStatus('Finish vendor setup before asking the buyer.');
                    return;
                  }
                  setBusy(true);
                  setMessage(null);
                  const result = await vendorAskQuestion(requestId, profileId, askBody.trim());
                  setBusy(false);
                  if (!result.ok) {
                    onAskStatus(result.error);
                    setMessage(result.error);
                    return;
                  }
                  setLeadStatus(detail.id, 'questioned', result.conversationId);
                  upsertLead({
                    ...detail,
                    status: 'questioned',
                    chatId: result.conversationId,
                  });
                  void refreshDesk();
                  onAskStatus(
                    result.filtered
                      ? 'Sent — we hid contact details. Opening chat…'
                      : 'Question sent. Opening chat…',
                  );
                  setShowAsk(false);
                  setAskBody('');
                  navigateStatic(vendorChatHref(result.conversationId));
                })();
              }}
            >
              Send question
            </Button>
            <Button
              variant="secondary"
              className="min-h-11"
              disabled={busy}
              onClick={() => {
                setShowAsk(false);
                setAskBody('');
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-foreground">{value}</dd>
    </div>
  );
}

function StatusPill({
  label,
  tone = 'default',
}: {
  label: string;
  tone?: 'default' | 'quote' | 'muted';
}) {
  return (
    <span
      className={cn(
        'rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide',
        tone === 'quote' && 'bg-orange-500 text-navy-900',
        tone === 'muted' && 'bg-card-muted text-muted-foreground',
        tone === 'default' && 'bg-navy-950 text-surface',
      )}
    >
      {label}
    </span>
  );
}
