'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input } from '@askalert/ui';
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
import { QUOTE_KIND, QUOTE_STATUS, leadPill, leadWaits, rateCardPriceForLead, resolveLead } from '../../lib/vendor/vendor-desk';
import { vendorAskQuestion } from '../../lib/app/conversation-remote';
import { navigateStatic, vendorChatHref } from '../../lib/app/static-nav';
import { QuoteComposer } from '../booking/quote-composer';
import {
  DEFAULT_VALID_HOURS,
  inspectionBreakdown,
  jobPriceBreakdown,
  quoteTerms,
  readBreakdownLines,
  type QuoteSubmission,
} from '../../lib/app/quote-lines';
import { appLimit } from '../../lib/app/app-limits';
import { LEAD_STEPS, leadNote, leadStep } from '../../lib/app/list-cards';
import { summaryField, visitTime, writtenDate } from '../../lib/readable';
import { mergeLead, bookingHref } from '../../lib/vendor/vendor-work';
import { ProgressSteps } from '../app/list-card';
import { Pill } from '../app/job-pill';
import { ReferenceLine } from '../app/support-id';
import { LeadPhotos } from './lead-photos';
import { LeadWords, briefWhen, buyerSaid } from './lead-brief-card';
import { LeadReview } from './lead-review';
import { openLeadChat } from '../../lib/app/booking-links-remote';
import { LeadPriceNote } from './lead-price-note';
import { QuoteSent, type SentKind } from './quote-sent';

type QuoteMode = 'send' | 'rate_card' | 'inspection_offer' | null;

const OPEN_QUOTE = ['sent', 'viewed', 'countered', 'accepted'];
/** What the server says about a lead that would change the page. */
const mark = (lead: VendorLead) => `${lead.id}|${lead.updatedAt ?? ''}|${lead.activeQuote?.status ?? ''}`;
const readable = (iso: string) => (iso.length <= 10 ? writtenDate(iso) : visitTime(iso));

export function LeadDetailPanel({
  lead,
  start = null,
  onAskStatus,
  onBack,
}: {
  lead: VendorLead;
  /** The form to open first, from the buttons on the card. */
  start?: 'quote' | 'decline' | null;
  onBack: () => void;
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
  // Nothing can be quoted once the lead has ended, was declined, or has been given to somebody.
  const waiting = leadWaits(detail);
  const booking = bookings.find((b) => b.leadId === detail.requestId && b.kind !== 'inspection') ?? bookings.find((b) => b.leadId === detail.requestId) ?? null;
  const talking = waiting && (detail.status === 'questioned' || Boolean(detail.chatId));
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
  const editable = (quote: { status: string } | null) => quote !== null && ['sent', 'viewed', 'countered'].includes(quote.status);
  const progressStep = leadStep(detail.status, detail.closed);
  const quoteHistory = detail.quotes ?? [];
  const canQuote = waiting && !booking && jobQuote?.status !== 'accepted';

  // Opening a different lead starts a clean form. A refresh of the same lead must never wipe what the
  // vendor is typing, so this runs only when the lead id changes.
  useEffect(() => {
    setMessage(null);
    setSentNow(null);
    setMode(start === 'quote' ? 'send' : null);
    setShowDecline(start === 'decline');
    setShowAsk(false);
    setAskBody('');
    setNote('');
    setDeclineReason('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id, start]);

  // New data about the same lead (the desk refreshes every 45 seconds) updates what is shown, not the form, and never takes a part away.
  useEffect(() => {
    setDetail((shown) => (shown.id === lead.id ? mergeLead(shown, lead) : lead));
  }, [lead]);

  // On a phone the page's own buttons take the place of the app's bottom bar.
  useEffect(() => {
    document.body.setAttribute('data-action-bar', '');
    return () => document.body.removeAttribute('data-action-bar');
  }, []);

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

  // The whole lead is read when it is opened, and again only when the list says something about it changed.
  const read = useRef<string[]>([]);
  const wanted = mark(lead);
  useEffect(() => {
    if (!webSupabaseEnabled() || read.current.includes(wanted)) return;
    const client = authClient();
    if (!client) return;
    let cancelled = false;
    setLoadingDetail(true);
    void getRemoteVendorLead(client, lead.id).then((result) => {
      if (cancelled) return;
      setLoadingDetail(false);
      if (result.ok) {
        read.current = [wanted, mark(result.lead)];
        setDetail(result.lead);
        upsertLead(result.lead);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lead.id, wanted, upsertLead]);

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
    setMessage('Quote withdrawn. You can send a new one.');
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

  const pill = leadPill(detail, nowMs);
  const jobWhen = briefWhen(detail.brief?.jobDate, detail.brief?.jobTime) ?? summaryField(detail.summary, 'Needed');
  const closes = detail.deadline ?? detail.expiresAt;
  const lines = buyerSaid(detail.summary, { title: detail.title, area: detail.area, category: detail.categoryName, problem: detail.brief?.problem });
  const firstLoad = loadingDetail && detail.publicRef === undefined;
  const earlier = quoteHistory.flatMap((quote) => [
    ...quote.revisions.filter((r) => r.revision < quote.revision).map((r) => ({ id: `${quote.id}-${r.revision}`, kind: quote.kind, amountMinor: r.amountMinor, message: r.message, at: r.createdAt, word: null as string | null })),
    ...(OPEN_QUOTE.includes(quote.status) ? [] : [{ id: quote.id, kind: quote.kind, amountMinor: quote.amountMinor, message: quote.message, at: quote.createdAt, word: QUOTE_STATUS[quote.status] }]),
  ]);

  const openForm = (next: QuoteMode) => {
    setMessage(null);
    setShowDecline(false);
    setShowAsk(false);
    setMode(next);
    window.setTimeout(() => document.getElementById('lead-form')?.scrollIntoView({ block: 'center' }), 50);
  };
  const openChat = () => {
    if (detail.chatId) return navigateStatic(vendorChatHref(detail.chatId));
    const client = authClient();
    if (!client || !webSupabaseEnabled()) return;
    void openLeadChat(client, detail.id).then((id) => {
      if (id) navigateStatic(vendorChatHref(id));
      else onAskStatus('Could not open the chat. Please try again.');
    });
  };
  const canChat = Boolean(detail.chatId) || webSupabaseEnabled();

  return (
    <section className="space-y-4 pb-24 md:rounded-[1.5rem] md:border md:border-border/60 md:bg-card md:p-5 md:pb-0 md:shadow-sm" aria-labelledby={`lead-detail-${detail.id}`}>
      <header>
        <button type="button" onClick={onBack} className="-mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-bold text-orange-text md:hidden"><span aria-hidden>←</span> Leads</button>
        <div className="flex items-start justify-between gap-3">
          <h2 id={`lead-detail-${detail.id}`} className="min-w-0 break-words text-2xl font-extrabold leading-tight tracking-tight">{detail.title}</h2>
          <Pill tone={pill.tone} className="mt-1">{pill.label}</Pill>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{[detail.categoryName === detail.title ? null : detail.categoryName, detail.area ?? 'Area not given'].filter(Boolean).join(' · ')}</p>
        {detail.matchedByTeam ? <p className="mt-1 text-sm font-semibold text-orange-text">Matched by the AskAlert team</p> : null}
      </header>

      {usingMockFallback ? <p className="rounded-xl border border-dashed border-orange-500/40 bg-orange-500/10 px-3 py-2 text-xs font-semibold text-foreground">Demo mode. Quotes stay on this device only.</p> : null}

      {progressStep === null ? null : <ProgressSteps label="Lead progress" steps={LEAD_STEPS} current={progressStep} />}
      {waiting ? null : <p className="text-sm text-muted-foreground">{leadNote(detail).text}</p>}

      <dl className="grid grid-cols-2 gap-2">
        <Tile label="Buyer needs it" value={jobWhen ?? 'Not given'} />
        {closes ? <Tile label="Quote before" value={readable(closes) ?? 'Not set'} /> : null}
        {booking && booking.amountMinor > 0 ? <Tile label="Booking value" value={formatNaira(createMoney(booking.amountMinor))} /> : null}
        {booking?.visitAt ? <Tile label="Visit" value={visitTime(booking.visitAt) ?? ''} /> : null}
      </dl>

      {booking && booking.kind !== 'inspection' && booking.currentStage === 'done' ? <LeadReview bookingId={booking.id} /> : null}

      <LeadWords brief={detail.brief} lines={lines} />

      {firstLoad ? <div aria-busy="true" aria-label="Loading the rest of this lead" className="h-28 rounded-2xl bg-border/50 motion-safe:animate-pulse" /> : null}
      {detail.photos && detail.photos.length > 0 ? <LeadPhotos photos={detail.photos} /> : null}

      {detail.transcript ? (
        <section aria-label="Voice note in words" className="space-y-1">
          <h3 className="text-base font-extrabold text-foreground">Voice note in words</h3>
          <p className="text-sm text-foreground">{detail.transcript}</p>
        </section>
      ) : null}

      {[jobQuote, inspectionOffer].map((quote) => quote ? (
        <section key={quote.id} aria-label="Your quote" className="rounded-2xl border border-border/60 bg-card px-4 py-3">
          <p className="flex items-start justify-between gap-3">
            <span className="text-sm font-extrabold text-foreground">{quote.kind === 'inspection_offer' ? 'Your visit offer' : 'Your quote'}</span>
            <span className="text-sm font-bold text-orange-text">{QUOTE_STATUS[quote.status]}</span>
          </p>
          <p className="mt-1 text-xl font-extrabold tabular-nums text-foreground">{formatNaira(createMoney(quote.amountMinor))}</p>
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
          <p className="mt-1 text-xs text-muted-foreground">{QUOTE_KIND[quote.kind]}{waiting && quote.validUntil ? ` · valid until ${visitTime(quote.validUntil)}` : ''}</p>
          {editable(quote) && waiting ? <Button variant="ghost" className="-ml-3 min-h-11 px-3" disabled={busy} onClick={() => void onWithdraw(quote)}>{quote.kind === 'inspection_offer' ? 'Withdraw visit offer' : 'Withdraw quote'}</Button> : null}
        </section>
      ) : null)}

      {earlier.length > 0 ? (
        <details className="rounded-2xl border border-border/60 px-4">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-foreground">Earlier versions ({earlier.length})</summary>
          <ul className="divide-y divide-border/60 pb-2">
            {earlier.map((row) => (
              <li key={row.id} className="py-2 text-sm">
                <span className="flex justify-between gap-3"><span className="font-bold tabular-nums">{formatNaira(createMoney(row.amountMinor))}</span><span className="text-xs text-muted-foreground">{visitTime(row.at)}</span></span>
                <span className="block break-words text-xs text-muted-foreground">{[QUOTE_KIND[row.kind], row.word, row.message].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {sentNow && mode === null ? <QuoteSent kind={sentNow.kind} amount={formatNaira(createMoney(sentNow.amountMinor))} chatId={detail.chatId} onClose={() => setSentNow(null)} /> : null}

      {message ? (
        <p className="mt-4 text-sm font-medium text-foreground" role="status">
          {message}
        </p>
      ) : null}

      <LeadPriceNote key={detail.id} leadId={detail.id} />

      {canQuote || mode ? <div id="lead-form" /> : null}
      {mode === 'send' || mode === 'rate_card' ? (
        <div className="rounded-2xl border border-border/60 bg-card p-3">
          <p className="mb-3 text-sm font-extrabold">{mode === 'rate_card' ? 'Quote from your rate card' : editable(jobQuote) ? 'Change your quote' : 'Send quote'}</p>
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
            onSubmit={(submission) => void submitJobPrice(mode === 'rate_card' ? 'rate_card' : 'custom', submission)}
            onCancel={() => setMode(null)}
          />
        </div>
      ) : null}

      {mode === 'inspection_offer' ? (
        <div className="space-y-3 rounded-2xl border border-border/60 bg-card p-3">
          <p className="text-sm font-extrabold">Visit offer</p>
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
              {editable(inspectionOffer) ? 'Update visit offer' : 'Send visit offer'}
            </Button>
            <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {showDecline && waiting ? (
        <div className="space-y-3 rounded-2xl border border-border/60 bg-card p-3">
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

      {!mode && !showDecline && !showAsk && waiting ? (
        <section aria-label="More ways to answer" className="space-y-2">
          {rateCard && canQuote ? <p className="text-sm text-muted-foreground">Your rate card says <b className="font-extrabold text-foreground">{formatNaira(createMoney(rateCard.amountMinor))}</b> for this service.</p> : null}
          <div className="flex flex-wrap gap-2">
            {canQuote && rateCard ? <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => openForm('rate_card')}>Use my rate card</Button> : null}
            {canQuote ? (
              <Button variant="secondary" className="min-h-11" disabled={busy}
                onClick={() => {
                  setQuoteMinor(inspectionOffer ? inspectionOffer.amountMinor : 5_000_00);
                  // Start from the time the buyer asked for; the vendor can change it.
                  const { inspectionDate, inspectionTime } = detail.brief ?? {};
                  if (!visitLocal && inspectionDate && inspectionTime) setVisitLocal(`${inspectionDate}T${inspectionTime}`);
                  openForm('inspection_offer');
                }}>
                {inspectionOffer ? 'Change visit offer' : 'Offer a visit first'}
              </Button>
            ) : null}
            <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => setShowAsk(true)}>Ask a question</Button>
          </div>
        </section>
      ) : null}

      {showAsk && waiting ? (
        <div className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4">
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

      <ReferenceLine id={detail.publicRef} />

      {mode || showDecline || showAsk ? null : <div className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t border-border/60 bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:sticky md:-mx-5 md:rounded-b-[1.5rem] md:px-5">
        {booking ? (
          <>
            {canChat ? <Button variant="secondary" className="min-h-11 flex-1" onClick={openChat}>Open chat</Button> : null}
            <Button href={bookingHref(booking)} className="min-h-11 flex-1">Open booking</Button>
          </>
        ) : !waiting ? (
          canChat ? <Button variant="secondary" className="min-h-11 flex-1" onClick={openChat}>Open chat</Button> : null
        ) : (
          <>
            {talking || !canChat ? null : (
              <Button variant="secondary" aria-label="Open chat" className="min-h-11 min-w-11 px-3" onClick={openChat}>
                <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M4 5h16v11H9l-5 4V5Z" /></svg>
              </Button>
            )}
            <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => { setMode(null); setShowAsk(false); setShowDecline(true); window.setTimeout(() => document.getElementById('lead-form')?.scrollIntoView({ block: 'center' }), 50); }}>Decline</Button>
            {canQuote ? <Button variant={talking ? 'secondary' : 'primary'} className="min-h-11 flex-1" disabled={busy} onClick={() => openForm('send')}>{editable(jobQuote) ? 'Change quote' : 'Send quote'}</Button> : null}
            {talking ? <Button className="min-h-11 flex-1" onClick={openChat}>Open chat</Button> : null}
          </>
        )}
      </div>}
    </section>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card px-3 py-2.5 md:bg-card-muted">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-extrabold text-foreground">{value}</dd>
    </div>
  );
}
