'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, cn } from '@askalert/ui';
import { PAYOUT_PARTS_COPY as COPY, TWO_PART_COPY as TWO } from '@askalert/core';
import { authClient } from '../../lib/auth/supabase-auth';
import { money } from '../../lib/app/booking-plan';
import {
  agreePart, chooseSplit, fetchPaymentCheck, fetchPayoutParts, markPartReady, partStateText, readPct, splitAmounts, triggerText,
  type PaymentCheck, type PayoutParts, type PayoutPlan,
} from '../../lib/app/payout-parts';
import { PaymentPullUp } from '../app/payment-pull-up';
import { usePaymentSandbox } from '../../lib/app/payment-mode';

const box = 'rounded-2xl border border-border bg-card p-4 text-sm';

/** The parts on an invoice. A split shows its amounts; an invoice from an older plan shows shares only. */
export function PlanSteps({ plan }: { plan: PayoutPlan }) {
  const minor = (trigger: string) => (trigger === 'start' ? plan.start_minor : plan.later_minor);
  return (
    <ol className="mt-3 space-y-3">
      {plan.stages.map((s, i) => (
        <li key={i} className="flex items-start gap-3">
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-card-muted text-xs font-extrabold text-foreground">{i + 1}</span>
          <span className="min-w-0">
            <span className="block font-semibold text-foreground">{s.name}: {s.pct}%{minor(s.trigger) !== undefined ? ` (${money(minor(s.trigger) ?? 0)})` : ''}</span>
            <span className="block text-muted-foreground">{triggerText(s.trigger, 'buyer')}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

const step = 'flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-xl font-extrabold text-foreground disabled:opacity-40';
/** A thumb of 32 px on a 44 px high track, so it is easy to catch with a finger. */
const slider = cn(
  'h-11 w-full min-w-0 cursor-pointer appearance-none bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
  '[&::-webkit-slider-runnable-track]:h-2 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-border',
  '[&::-webkit-slider-thumb]:-mt-3 [&::-webkit-slider-thumb]:size-8 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-orange-500',
  '[&::-moz-range-track]:h-2 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-border',
  '[&::-moz-range-thumb]:size-8 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-orange-500',
);

/** The buyer's choice: off each time, then the share released when the job starts. */
export function SplitChooser({ priceMinor, maxPct, on, pct, onChange }: {
  priceMinor: number;
  maxPct: number;
  on: boolean;
  pct: number;
  onChange: (next: { on: boolean; pct: number }) => void;
}) {
  const max = Math.min(maxPct, 100);
  const set = (value: string | number) => onChange({ on: true, pct: readPct(value, max) });
  const { startMinor, laterMinor } = splitAmounts(priceMinor, pct);
  return (
    <section className={box}>
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 font-bold text-foreground">
        {TWO.switchLabel}
        <input type="checkbox" role="switch" aria-checked={on} checked={on} onChange={(e) => onChange({ on: e.target.checked, pct: 0 })} className="size-6 accent-orange-500" />
      </label>
      {on ? (
        <div className="mt-2 space-y-3">
          <p className="text-muted-foreground">{TWO.agreeFirst}</p>
          <div className="flex items-center gap-2">
            <button type="button" className={step} aria-label={TWO.less} disabled={pct <= 0} onClick={() => set(pct - 1)}>−</button>
            <input type="range" min={0} max={max} step={1} value={pct} aria-label={TWO.sliderLabel} aria-valuetext={`${pct}%`} onChange={(e) => set(e.target.value)} className={slider} />
            <button type="button" className={step} aria-label={TWO.more} disabled={pct >= max} onClick={() => set(pct + 1)}>+</button>
            <label className="flex shrink-0 items-center gap-1 font-bold text-foreground">
              <span className="sr-only">{TWO.numberLabel}</span>
              <input type="text" inputMode="numeric" value={String(pct)} onFocus={(e) => e.target.select()} onChange={(e) => set(e.target.value)} className="min-h-11 w-14 rounded-xl border border-border bg-card px-2 text-center tabular-nums text-foreground" />
              %
            </label>
          </div>
          <dl aria-live="polite" className="space-y-2">
            {([[TWO.start, pct, startMinor], [TWO.done, 100 - pct, laterMinor]] as const).map(([label, share, minor]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{label} ({share}%)</dt>
                <dd className="shrink-0 font-extrabold tabular-nums text-foreground">{money(minor)}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">{pct === 0 ? TWO.allAfter : pct === 100 ? TWO.allStart : TWO.payOnce}</p>
        </div>
      ) : null}
    </section>
  );
}

/** What the buyer is about to pay, with their choice. The figures always come from the server; the button waits for them. */
export function usePaymentCheck(target: { quoteId: string } | { bookingId: string } | null) {
  const key = target ? JSON.stringify(target) : null;
  const [check, setCheck] = useState<PaymentCheck | null>(null);
  const [split, setSplit] = useState({ on: false, pct: 0 });
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const startPct = split.on ? split.pct : 0;
  // Off again every time it opens.
  useEffect(() => {
    setCheck(null);
    setSplit({ on: false, pct: 0 });
    setFailed(false);
  }, [key]);
  useEffect(() => {
    const client = authClient();
    if (!client || !key) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void fetchPaymentCheck(client, JSON.parse(key) as NonNullable<typeof target>, startPct).then((next) => {
        if (!live) return;
        setFailed(!next);
        if (next) setCheck(next);
      });
    }, startPct > 0 ? 250 : 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [key, startPct, round]);
  const chooser: ReactNode = check?.split ? <SplitChooser priceMinor={check.price_minor} maxPct={check.split.max_pct} on={split.on} pct={split.pct} onChange={setSplit} /> : null;
  return { check, startPct, chooser, failed, ready: check !== null && (check.split?.start_pct ?? 0) === startPct, reload: () => setRound((n) => n + 1) };
}

/** The check before the invoice for a booking whose job price was agreed after a visit or a skipped visit. */
export function BookingPlanCheck({ bookingId, onClose, onConfirmed }: { bookingId: string | null; onClose: () => void; onConfirmed: () => void }) {
  const sandbox = usePaymentSandbox();
  const { check, startPct, chooser, failed, ready, reload } = usePaymentCheck(bookingId ? { bookingId } : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [bookingId]);
  const confirm = async () => {
    const client = authClient();
    if (!client || !bookingId) return;
    setBusy(true);
    setError(null);
    const ok = !check?.split || (await chooseSplit(client, bookingId, startPct));
    setBusy(false);
    if (ok) {
      onConfirmed();
      return;
    }
    setError('The amounts changed. Check them again, then continue.');
    reload();
  };
  return (
    <PaymentPullUp open={bookingId !== null} onOpenChange={(o) => (o ? undefined : onClose())} heading="Before you pay" amountMinor={check?.total_minor ?? null} check={check}
      sandbox={sandbox} busy={busy} error={error ?? (failed ? 'We could not load this payment. Close this and try again.' : null)} disabled={!ready} onConfirm={() => void confirm()}>
      {chooser}
    </PaymentPullUp>
  );
}

/** The parts of a booking that is already paid, for both sides. It shows whatever the switch says now: a running booking keeps its parts. */
export function PayoutPartsView({ data, busy, onAct }: { data: PayoutParts; busy: boolean; onAct: (id: string) => void }) {
  const paid = data.parts.filter((p) => p.state === 'paid').length;
  const split = data.parts.length <= 2;
  const heading = data.role === 'buyer' ? COPY.heading : !split ? 'Your payments for this job' : data.parts.length === 1 ? TWO.vendorAllStart : TWO.vendorHeading;
  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm" aria-labelledby="payout-parts-heading">
      <h2 id="payout-parts-heading" className="text-base font-extrabold text-foreground">{heading}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{paid} of {data.parts.length} parts paid</p>
      <ol className="mt-3 space-y-3">
        {data.parts.map((p) => (
          <li key={p.id} className="rounded-2xl border border-border/60 p-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold text-foreground">{p.no}. {p.name} ({p.pct}%)</p>
              <p className="shrink-0 font-extrabold tabular-nums text-foreground">{p.net_minor !== undefined ? money(p.net_minor) : p.job_minor ? money(p.job_minor) : `${p.pct}%`}</p>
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
