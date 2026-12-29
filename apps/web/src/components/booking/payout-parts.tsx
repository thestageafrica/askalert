'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { PAYOUT_PARTS_COPY as COPY } from '@askalert/core';
import { authClient } from '../../lib/auth/supabase-auth';
import { money } from '../../lib/app/booking-plan';
import {
  agreePart, choosePayoutPlan, confirmPayoutPlan, fetchPaymentCheck, fetchPayoutParts, fetchPayoutPreview, markPartReady, partStateText, triggerText,
  type PaymentCheck, type PayoutParts, type PayoutPlan, type PayoutPreview,
} from '../../lib/app/payout-parts';
import { PaymentPullUp } from '../app/payment-pull-up';
import { usePaymentSandbox } from '../../lib/app/payment-mode';

const box = 'rounded-2xl border border-border bg-card p-4 text-sm';

/** The plan as the buyer reads it: shares and moments, never the vendor's amounts. */
export function PlanSteps({ plan, afterDays }: { plan: PayoutPlan; afterDays?: number }) {
  return (
    <ol className="mt-3 space-y-3">
      {plan.stages.map((s, i) => (
        <li key={i} className="flex items-start gap-3">
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-card-muted text-xs font-extrabold text-foreground">{i + 1}</span>
          <span className="min-w-0">
            <span className="block font-semibold text-foreground">{s.name}: {s.pct}%</span>
            <span className="block text-muted-foreground">{triggerText(s.trigger, 'buyer', afterDays)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The plan inside the check before the invoice, with the tick the buyer gives. */
export function PlanAgreement({ plan, agreed, onAgree }: { plan: NonNullable<PaymentCheck['plan']>; agreed: boolean; onAgree: (on: boolean) => void }) {
  return (
    <section className={box} aria-labelledby="payout-plan-heading">
      <h3 id="payout-plan-heading" className="font-bold text-foreground">{COPY.heading}</h3>
      <p className="mt-1 text-muted-foreground">{COPY.buyerIntro}</p>
      <PlanSteps plan={plan} afterDays={plan.after_days} />
      {plan.stages.some((s) => s.trigger === 'buyer_ok') ? (
        <p className="mt-3 text-muted-foreground">When the vendor says a part is ready, you have {plan.answer_days} {plan.answer_days === 1 ? 'day' : 'days'} to answer. After that it can count as agreed.</p>
      ) : null}
      <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 font-semibold text-foreground">
        <input type="checkbox" checked={agreed} onChange={(e) => onAgree(e.target.checked)} className="size-5 accent-orange-500" />
        {COPY.buyerConfirm}
      </label>
    </section>
  );
}

/** The check before the invoice for a booking whose job price was agreed after a visit or a skipped visit. */
export function BookingPlanCheck({ bookingId, onClose, onConfirmed }: { bookingId: string | null; onClose: () => void; onConfirmed: () => void }) {
  const sandbox = usePaymentSandbox();
  const [check, setCheck] = useState<PaymentCheck | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const client = authClient();
    if (!client || !bookingId) return;
    const next = await fetchPaymentCheck(client, { bookingId });
    setCheck(next);
    if (!next) setError('We could not load this payment. Close this and try again.');
  }, [bookingId]);
  useEffect(() => {
    setCheck(null);
    setAgreed(false);
    setError(null);
    void load();
  }, [load]);
  const confirm = async () => {
    const client = authClient();
    if (!client || !bookingId || !check) return;
    setBusy(true);
    setError(null);
    const ok = !check.plan || (await confirmPayoutPlan(client, bookingId, check.plan.key));
    setBusy(false);
    if (ok) {
      onConfirmed();
      return;
    }
    setAgreed(false);
    setError('How the vendor gets paid has changed. Read it again, then continue.');
    await load();
  };
  return (
    <PaymentPullUp open={bookingId !== null} onOpenChange={(o) => (o ? undefined : onClose())} heading="Before you pay" amountMinor={check?.total_minor ?? null} check={check}
      sandbox={sandbox} busy={busy} error={error} disabled={!check || (check.plan !== null && !agreed)} onConfirm={() => void confirm()}>
      {check?.plan ? <PlanAgreement plan={check.plan} agreed={agreed} onAgree={setAgreed} /> : null}
    </PaymentPullUp>
  );
}

/** The parts of a booking that is already paid, for both sides. It shows whatever the switch says now: a running booking keeps its parts. */
export function PayoutPartsView({ data, busy, onAct }: { data: PayoutParts; busy: boolean; onAct: (id: string) => void }) {
  const paid = data.parts.filter((p) => p.state === 'paid').length;
  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm" aria-labelledby="payout-parts-heading">
      <h2 id="payout-parts-heading" className="text-base font-extrabold text-foreground">{data.role === 'buyer' ? COPY.heading : 'Your payments for this job'}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{paid} of {data.parts.length} parts paid</p>
      <ol className="mt-3 space-y-3">
        {data.parts.map((p) => (
          <li key={p.id} className="rounded-2xl border border-border/60 p-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold text-foreground">{p.no}. {p.name}</p>
              <p className="shrink-0 font-extrabold tabular-nums text-foreground">{p.net_minor !== undefined ? money(p.net_minor) : `${p.pct}%`}</p>
            </div>
            {p.gross_minor !== undefined && (p.payout_fee_minor ?? 0) > 0 ? (
              <p className="text-xs text-muted-foreground">{money(p.gross_minor)} less {money(p.payout_fee_minor ?? 0)} transfer fee</p>
            ) : null}
            <p className={cn('mt-1', p.state === 'paused' || p.state === 'failed' ? 'font-semibold text-danger' : 'text-muted-foreground')}>{partStateText(p, data.role, data.after_days)}</p>
            {p.can_agree || p.can_mark_ready ? (
              <Button type="button" className="mt-3 min-h-11 w-full" disabled={busy} onClick={() => onAct(p.id)}>{p.can_agree ? 'Yes, this part is done' : 'Tell the buyer it is ready'}</Button>
            ) : null}
            {p.can_agree ? <p className="mt-2 text-xs text-muted-foreground">Something wrong? Use “Report a problem” on this booking. That pauses the payment.</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function PayoutPartsCard({ bookingId, version }: { bookingId: string; version: number }) {
  const [data, setData] = useState<PayoutParts | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    const client = authClient();
    if (client) setData(await fetchPayoutParts(client, bookingId));
  }, [bookingId]);
  useEffect(() => {
    void load();
  }, [load, version]);
  if (!data || data.parts.length === 0) return null;
  const act = async (id: string) => {
    const client = authClient();
    if (!client) return;
    setBusy(true);
    setError(!(await (data.role === 'buyer' ? agreePart(client, id) : markPartReady(client, id))));
    await load();
    setBusy(false);
  };
  return (
    <div>
      <PayoutPartsView data={data} busy={busy} onAct={(id) => void act(id)} />
      {error ? <p role="alert" className="mt-2 text-sm text-danger">That did not go through. Please try again.</p> : null}
    </div>
  );
}

/** What a vendor is shown before sending a price: every part, its fee, and what one payment would cost instead. */
export function PayoutPreviewView({ preview, onChoose }: { preview: PayoutPreview; onChoose: (id: string) => void }) {
  const plan = preview.plan;
  if (!plan) return null;
  const fees = plan.parts.reduce((n, p) => n + p.fee_minor, 0);
  return (
    <section className={box} aria-labelledby="payout-preview-heading">
      <h3 id="payout-preview-heading" className="font-bold text-foreground">{COPY.vendorHeading}</h3>
      <p className="mt-1 text-muted-foreground">{COPY.vendorIntro}</p>
      <ol className="mt-3 space-y-2">
        {plan.parts.map((p, i) => (
          <li key={i} className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block font-semibold text-foreground">{i + 1}. {p.name} ({p.pct}%)</span>
              <span className="block text-xs text-muted-foreground">{triggerText(p.trigger, 'vendor')}. {money(p.gross_minor)} less {money(p.fee_minor)} transfer fee</span>
            </span>
            <span className="shrink-0 font-extrabold tabular-nums text-foreground">{money(p.net_minor)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-muted-foreground">
        Transfer fees in all: {money(fees)}.{preview.one_payment_fee_minor !== undefined ? ` One payment at the end would cost ${money(preview.one_payment_fee_minor)}.` : ''}
      </p>
      {preview.choices && preview.choices.length > 1 ? (
        <label className="mt-3 block text-sm font-semibold text-foreground">
          Plan for your next quotes
          <select value={plan.id} onChange={(e) => onChoose(e.target.value)} className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-card px-3 text-foreground">
            {preview.choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      ) : null}
    </section>
  );
}

export function PayoutPreviewCard({ target, priceMinor }: { target: { category: string } | { bookingId: string }; priceMinor: number }) {
  const [preview, setPreview] = useState<PayoutPreview | null>(null);
  const [round, setRound] = useState(0);
  const key = JSON.stringify(target);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      const client = authClient();
      if (!client || priceMinor <= 0) {
        setPreview(null);
        return;
      }
      void fetchPayoutPreview(client, JSON.parse(key) as typeof target, priceMinor).then((p) => {
        if (live) setPreview(p);
      });
    }, 400);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [key, priceMinor, round]);
  const choose = async (id: string) => {
    const client = authClient();
    if (client && (await choosePayoutPlan(client, id))) setRound((n) => n + 1);
  };
  return preview ? <PayoutPreviewView preview={preview} onChoose={(id) => void choose(id)} /> : null;
}
