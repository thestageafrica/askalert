'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button, Input, cn } from '@askalert/ui';
import { createMoney, formatNaira, formatNairaInput, parseNairaInput } from '@askalert/payments/browser';
import type { VendorLead, VendorQuoteKind } from '../../lib/vendor/types';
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
import { LeadSummaryCard } from './lead-summary-card';
import { LeadBriefCard } from './lead-brief-card';
import { ProgressSteps } from '../app/list-card';
import { LEAD_STEPS, leadStep } from '../../lib/app/list-cards';
import { LeadBookingCard } from './lead-booking-card';
import { SupportId } from '../app/support-id';
import { openLeadChat } from '../../lib/app/booking-links-remote';

type QuoteMode = 'rate_card' | 'custom' | 'itemised' | 'inspection_offer' | 'revise' | null;

type LineItem = { id: string; label: string; amountMinor: number };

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
  const [lineItems, setLineItems] = useState<LineItem[]>([
    { id: '1', label: 'Labour', amountMinor: 0 },
    { id: '2', label: 'Materials', amountMinor: 0 },
  ]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // The fetched lead knows nothing about the booking, so it is resolved here the same way as the list.
  const detail = useMemo(() => resolveLead(loaded, bookings, nowMs), [loaded, bookings, nowMs]);
  const waiting = ['new', 'quoted', 'questioned'].includes(detail.status);
  const finished = Boolean(detail.closed);
  const rateCard = useMemo(() => rateCardPriceForLead(draft, detail), [draft, detail]);
  const activeQuote =
    detail.activeQuote ??
    detail.quotes?.find((quote) =>
      ['sent', 'viewed', 'countered', 'accepted'].includes(quote.status),
    ) ??
    null;
  const progressStep = leadStep(detail.status, detail.closed);
  const itemisedTotal = lineItems.reduce((sum, item) => sum + item.amountMinor, 0);
  const expiry = formatExpiryCountdown(detail.expiresAt, nowMs);
  const quoteHistory = detail.quotes ?? [];
  const canQuote =
    !finished &&
    (detail.status === 'new' ||
      detail.status === 'questioned' ||
      detail.status === 'expired' ||
      !activeQuote);

  // Opening a different lead starts a clean form. A refresh of the same lead must never wipe what the
  // vendor is typing, so this runs only when the lead id changes.
  useEffect(() => {
    setMessage(null);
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
    setQuoteMinor(priced?.amountMinor ?? lead.budgetMinor);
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

  const sendQuote = async (
    kind: VendorQuoteKind,
    amountMinor: number,
    breakdown: Record<string, unknown>,
  ) => {
    if (amountMinor < 100_00 && kind !== 'inspection_offer') {
      setMessage('Enter a valid amount (at least ₦100).');
      return;
    }
    if (kind === 'inspection_offer' && amountMinor < 0) {
      setMessage('Inspection fee cannot be negative.');
      return;
    }
    setBusy(true);
    setMessage(null);
    const client = authClient();
    if (webSupabaseEnabled() && client) {
      const result = await sendRemoteVendorQuote(client, {
        leadId: detail.id,
        kind,
        amountMinor,
        breakdown,
        message: note,
        validHours: 48,
        channel: 'app',
      });
      if (!result.ok) {
        setBusy(false);
        setMessage(result.error);
        return;
      }
      applyLocalQuote(amountMinor, kind, result.quoteId);
      await refreshDesk();
    } else {
      applyLocalQuote(amountMinor, kind);
    }
    setBusy(false);
    setMode(null);
    setMessage(`Quote of ${formatNaira(createMoney(amountMinor))} sent.`);
  };

  const onRevise = async () => {
    if (!activeQuote) {
      return;
    }
    if (quoteMinor < 100_00) {
      setMessage('Enter a valid revised amount.');
      return;
    }
    setBusy(true);
    const client = authClient();
    if (webSupabaseEnabled() && client) {
      const result = await reviseRemoteVendorQuote(client, {
        quoteId: activeQuote.id,
        amountMinor: quoteMinor,
        message: note,
      });
      if (!result.ok) {
        setBusy(false);
        setMessage(result.error);
        return;
      }
      await refreshDesk();
      const refreshed = await getRemoteVendorLead(client, detail.id);
      if (refreshed.ok) {
        setDetail(refreshed.lead);
        upsertLead(refreshed.lead);
      }
    } else {
      applyLocalQuote(quoteMinor, activeQuote.kind, activeQuote.id);
    }
    setBusy(false);
    setMode(null);
    setMessage('Quote revised.');
  };

  const onWithdraw = async () => {
    if (!activeQuote) {
      return;
    }
    setBusy(true);
    const client = authClient();
    if (webSupabaseEnabled() && client) {
      const result = await withdrawRemoteVendorQuote(client, activeQuote.id);
      if (!result.ok) {
        setBusy(false);
        setMessage(result.error);
        return;
      }
      await refreshDesk();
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
          {waiting && activeQuote ? <StatusPill label={`quote ${activeQuote.status}`} tone="quote" /> : null}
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
        <Meta label="Area" value={detail.area} />
        <Meta
          label="Budget"
          value={
            detail.budgetMinMinor &&
            detail.budgetMaxMinor &&
            detail.budgetMinMinor !== detail.budgetMaxMinor
              ? `${formatNaira(createMoney(detail.budgetMinMinor))} – ${formatNaira(createMoney(detail.budgetMaxMinor))}`
              : formatNaira(createMoney(detail.budgetMinor))
          }
        />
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

      {activeQuote ? (
        <div className="mt-5 rounded-2xl border border-orange-500/30 bg-orange-500/10 px-4 py-3">
          <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Active quote</p>
          <p className="mt-1 text-lg font-extrabold text-foreground">
            {formatNaira(createMoney(activeQuote.amountMinor))}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {activeQuote.kind.replace('_', ' ')} · {activeQuote.status}
            {activeQuote.validUntil
              ? ` · valid until ${new Date(activeQuote.validUntil).toLocaleString('en-NG')}`
              : ''}
          </p>
        </div>
      ) : null}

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
                    {quote.kind.replace('_', ' ')} · r{quote.revision} · {quote.status}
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

      {message ? (
        <p className="mt-4 text-sm font-medium text-foreground" role="status">
          {message}
        </p>
      ) : null}

      {mode === 'rate_card' || mode === 'custom' || mode === 'inspection_offer' || mode === 'revise' ? (
        <div className="mt-4 space-y-3">
          <Input
            label={mode === 'revise' ? 'Revised quote (₦)' : 'Your quote (₦)'}
            value={formatNairaInput(quoteMinor)}
            onChange={(event) => setQuoteMinor(parseNairaInput(event.target.value) || 0)}
          />
          {mode === 'inspection_offer' ? (
            <Input
              label="Inspection date and time"
              type="datetime-local"
              value={visitLocal}
              onChange={(event) => setVisitLocal(event.target.value)}
            />
          ) : null}
          <Input
            label="Note to buyer"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Optional"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() => {
                if (mode === 'revise') {
                  void onRevise();
                  return;
                }
                if (mode === 'inspection_offer') {
                  const at = visitLocal ? new Date(visitLocal) : null;
                  if (!at || Number.isNaN(at.getTime())) {
                    setMessage('Choose the date and time of the inspection visit.');
                    return;
                  }
                  if (at.getTime() <= Date.now()) {
                    setMessage('The visit time must be in the future.');
                    return;
                  }
                  void sendQuote(mode, quoteMinor, { visitAt: at.toISOString() });
                  return;
                }
                void sendQuote(mode, quoteMinor, {});
              }}
            >
              {mode === 'revise' ? 'Send revision' : 'Send quote'}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {mode === 'itemised' ? (
        <div className="mt-4 space-y-3 rounded-2xl border border-border/60 p-3">
          <p className="text-sm font-extrabold">Itemised quote</p>
          {lineItems.map((item, index) => (
            <div key={item.id} className="grid gap-2 sm:grid-cols-2">
              <Input
                label={`Line ${index + 1} label`}
                value={item.label}
                onChange={(event) => {
                  const next = [...lineItems];
                  next[index] = { ...item, label: event.target.value };
                  setLineItems(next);
                }}
              />
              <Input
                label="Amount (₦)"
                value={formatNairaInput(item.amountMinor)}
                onChange={(event) => {
                  const next = [...lineItems];
                  next[index] = {
                    ...item,
                    amountMinor: parseNairaInput(event.target.value) || 0,
                  };
                  setLineItems(next);
                }}
              />
            </div>
          ))}
          <Button
            variant="ghost"
            onClick={() =>
              setLineItems([
                ...lineItems,
                { id: crypto.randomUUID(), label: '', amountMinor: 0 },
              ])
            }
          >
            Add line
          </Button>
          <Input
            label="Note to buyer"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <p className="text-sm font-semibold">Total {formatNaira(createMoney(itemisedTotal))}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() => {
                const breakdown = Object.fromEntries(
                  lineItems
                    .filter((item) => item.label.trim() && item.amountMinor > 0)
                    .map((item) => [item.label.trim(), item.amountMinor]),
                );
                void sendQuote('custom', itemisedTotal, breakdown);
              }}
            >
              Send itemised quote
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setMode(null)}>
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
                  disabled={busy || !rateCard}
                  onClick={() => {
                    if (!rateCard) {
                      return;
                    }
                    setQuoteMinor(rateCard.amountMinor);
                    setMode('rate_card');
                  }}
                >
                  Rate-card quote
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setQuoteMinor(detail.budgetMinor || rateCard?.amountMinor || 0);
                    setMode('custom');
                  }}
                >
                  Custom quote
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setLineItems([
                      {
                        id: '1',
                        label: 'Labour',
                        amountMinor: Math.round((detail.budgetMinor || 0) * 0.7),
                      },
                      {
                        id: '2',
                        label: 'Materials',
                        amountMinor: Math.round((detail.budgetMinor || 0) * 0.3),
                      },
                    ]);
                    setMode('itemised');
                  }}
                >
                  Itemised quote
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setQuoteMinor(5_000_00);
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

            {activeQuote && ['sent', 'viewed', 'countered'].includes(activeQuote.status) ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setQuoteMinor(activeQuote.amountMinor);
                    setMode('revise');
                  }}
                >
                  Revise quote
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => void onWithdraw()}>
                  Withdraw
                </Button>
              </>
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
