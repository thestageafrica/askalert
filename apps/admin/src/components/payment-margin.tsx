'use client';

import { Gate } from './gate';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { paymentHref } from '../lib/payment-links';
import { moneyProblem, type MoneyProblem } from '../lib/money-errors';
import { MoneyProblemNotice } from './money-problem';

const row = z.object({
  payment_id: z.string(),
  purpose: z.string(),
  variance_minor: z.number().nullable(),
  margin_minor: z.number().nullable(),
  paid_at: z.string().nullable().optional(),
  cost_source: z.string().nullable().optional(),
  settled_at: z.string().nullable().optional(),
  settled_by: z.string().nullable().optional(),
  waiting: z.boolean().optional(),
});
const settledFields = {
  settled_at: z.string().nullable().optional(),
  settled_by: z.string().nullable().optional(),
  waiting: z.boolean().optional(),
};
const paymentRow = z.object({
  payment_id: z.string(),
  purpose: z.string(),
  paid_at: z.string().nullable(),
  total_minor: z.number(),
  holds_payout: z.boolean().optional(),
  ...settledFields,
});
type PaymentRow = z.infer<typeof paymentRow>;
const rateRow = z.object({
  ...settledFields,
  cost_source: z.string().nullable().optional(),
  payment_id: z.string(),
  purpose: z.string(),
  paid_at: z.string(),
  card_class: z.string().nullable(),
  cost_minor: z.number(),
  total_minor: z.number(),
  rate_pct: z.number(),
  estimated: z.boolean(),
});
const reportSchema = z.object({
  variance_total_minor: z.number(),
  variance: z.array(row),
  uncovered: z.array(row),
  negative_margin: z.array(row),
  observed_rates: z.array(rateRow),
  average_rate_pct: z.number().nullable(),
  awaiting_settlement: z.array(paymentRow).default([]),
  recently_settled: z.array(paymentRow).default([]),
});
type Report = z.infer<typeof reportSchema>;

function fmt(minor: number | null): string {
  if (minor === null) return 'Not known';
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : '';

const COST_SOURCE: Record<string, string> = {
  settled: 'Flutterwave (charge less amount settled)',
  reported: 'Reported by Flutterwave',
  reported_plus_vat: 'Flutterwave fee plus VAT added by us',
  estimated: 'Estimated from our rates',
};
const sourceLabel = (source: string | null | undefined) => (source ? (COST_SOURCE[source] ?? source) : 'No figure');

function settledText(r: { settled_at?: string | null; settled_by?: string | null; waiting?: boolean }): string {
  if (r.settled_at) return `Settled ${day(r.settled_at)}${r.settled_by ? ` by ${r.settled_by}` : ''}`;
  return r.waiting ? 'Waiting' : 'Not needed';
}

function Awaiting({ rows, focus, onSettle }: { rows: PaymentRow[]; focus: string | null; onSettle: (id: string, note: string) => Promise<void> }) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  return (
    <div>
      <h3 className="mb-1 text-sm font-extrabold">Awaiting settlement ({rows.length})</h3>
      {rows.length === 0 ? <p className="text-xs text-muted-foreground">Nothing is waiting.</p> : null}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.payment_id} className={`rounded-xl border p-3 text-xs ${focus === r.payment_id ? 'border-orange-500' : 'border-border'}`}>
            <p className="font-semibold">
              <Link href={paymentHref(r.payment_id)} className="underline">{fmt(r.total_minor)}</Link> · {r.purpose} · paid {day(r.paid_at)}
              {r.holds_payout ? ' · a payout is waiting on this' : ''}
            </p>
            <p className="break-all font-mono text-[11px] text-muted-foreground">{r.payment_id}</p>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <input
                value={notes[r.payment_id] ?? ''}
                onChange={(e) => setNotes((n) => ({ ...n, [r.payment_id]: e.target.value }))}
                placeholder="Note, for example the statement date"
                aria-label="Settlement note"
                className="min-h-11 min-w-40 flex-1 rounded-xl border border-border bg-background px-3 text-sm"
              />
              <Gate rpc="admin_mark_payment_settled"><Button size="md" variant="secondary" disabled={(notes[r.payment_id] ?? '').trim().length < 5}
                onClick={() => void onSettle(r.payment_id, (notes[r.payment_id] ?? '').trim())}>Mark settled</Button></Gate>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ObservedRates({ rows, average }: { rows: Report['observed_rates']; average: number | null }) {
  return (
    <div className="overflow-x-auto">
      <h3 className="mb-1 text-sm font-extrabold">Observed provider rate ({rows.length})</h3>
      <p className="mb-2 text-xs text-muted-foreground">
        Provider cost divided by the total paid. Average of figures Flutterwave itself gave:{' '}
        {average === null ? 'Not known' : `${average}%`}. Estimated figures and figures with VAT added by us are left out.
      </p>
      {rows.length > 0 && (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="pb-2 pr-3">Paid</th>
              <th className="pb-2 pr-3">Purpose</th>
              <th className="pb-2 pr-3">Card or bank</th>
              <th className="pb-2 pr-3 text-right">Total paid</th>
              <th className="pb-2 pr-3 text-right">Provider cost</th>
              <th className="pb-2 pr-3 text-right">Observed provider rate</th>
              <th className="pb-2 pr-3">Cost source</th>
              <th className="pb-2">Settled</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.payment_id} className="border-t border-border">
                <td className="py-1 pr-3">{day(r.paid_at)}</td>
                <td className="py-1 pr-3">{r.purpose}</td>
                <td className="py-1 pr-3">{r.card_class ?? 'unknown'}</td>
                <td className="py-1 pr-3 text-right font-mono"><Link href={paymentHref(r.payment_id)} className="underline">{fmt(r.total_minor)}</Link></td>
                <td className="py-1 pr-3 text-right font-mono">{fmt(r.cost_minor)}</td>
                <td className="py-1 pr-3 text-right font-mono">{r.rate_pct}%</td>
                <td className="py-1 pr-3">{sourceLabel(r.cost_source)}</td>
                <td className="py-1">{settledText(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function List({ title, rows }: { title: string; rows: Report['variance'] }) {
  return (
    <div className="overflow-x-auto">
      <h3 className="mb-2 text-sm font-extrabold">{title} ({rows.length})</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">None in this period.</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="pb-2 pr-3">Payment</th>
              <th className="pb-2 pr-3">Paid</th>
              <th className="pb-2 pr-3">Purpose</th>
              <th className="pb-2 pr-3 text-right">Variance</th>
              <th className="pb-2 text-right">Margin</th>
              <th className="pb-2 pr-3">Cost source</th>
              <th className="pb-2">Settled</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.payment_id} className="border-t border-border">
                <td className="py-1 pr-3 font-mono"><Link href={paymentHref(r.payment_id)} className="underline">{r.payment_id}</Link></td>
                <td className="py-1 pr-3">{day(r.paid_at)}</td>
                <td className="py-1 pr-3">{r.purpose}</td>
                <td className="py-1 pr-3 text-right font-mono">{fmt(r.variance_minor)}</td>
                <td className="py-1 pr-3 text-right font-mono">{fmt(r.margin_minor)}</td>
                <td className="py-1 pr-3">{sourceLabel(r.cost_source)}</td>
                <td className="py-1">{settledText(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Whether the processing fee covered what the provider took, and what to record when more is known. */
export function PaymentMargin({ days }: { days: number }) {
  const [report, setReport] = useState<Report | null>(null);
  const [form, setForm] = useState({ payment: '', note: '', amount: '', fee: '', ref: '' });
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<MoneyProblem | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function load() {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const { data, error } = await adminRpc(sb, 'admin_payment_margin_report', {
      p_from: new Date(Date.now() - days * 86_400_000).toISOString(),
    });
    const parsed = error ? null : reportSchema.safeParse(data);
    if (!parsed?.success) { setNotice('Could not load the margin report.'); return; }
    setNotice(null);
    setReport(parsed.data);
  }

  async function record(fn: string, args: Record<string, unknown>) {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const { data, error } = await adminRpc(sb, fn, args);
    setProblem(error ? moneyProblem(error.message) : null);
    if (error) { setNotice(null); return; }
    await load();
    setNotice((data as { ok?: boolean } | null)?.ok === false ? 'Not recorded: there is no paid payment with that ID.' : 'Recorded.');
  }

  // The report is on screen without pressing anything, so what was marked stays visible after a reload.
  useEffect(() => {
    setFocus(new URLSearchParams(window.location.search).get('payment'));
    void load();
    // load reads only `days`.
  }, [days]);

  const kobo = (v: string) => Math.round(Number(v || '0') * 100);
  const base = { p_payment_id: form.payment.trim() };
  const ready = form.payment.trim() !== '' && form.note.trim().length >= 3;

  return (
    <div className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-extrabold">Processing fee check</h2>
        <Button size="md" variant="secondary" onClick={() => void load()}>Run processing fee check</Button>
      </div>
      {report && (
        <>
          <Awaiting rows={report.awaiting_settlement} focus={focus}
            onSettle={(id, note) => record('admin_mark_payment_settled', { p_payment_id: id, p_reason: note })} />
          {report.recently_settled.length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-extrabold">Marked settled in the last 30 days</h3>
              <ul className="space-y-1 text-xs">
                {report.recently_settled.map((r) => (
                  <li key={r.payment_id} className={focus === r.payment_id ? 'font-bold' : ''}>
                    <Link href={paymentHref(r.payment_id)} className="underline">{fmt(r.total_minor)}</Link> · {r.purpose} · paid {day(r.paid_at)} · {settledText(r)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Variance, fee collected less provider cost: {fmt(report.variance_total_minor)}</p>
          <List title="Variance" rows={report.variance} />
          <List title="Payments where the fee line did not cover the fee" rows={report.uncovered} />
          <List title="Payments with negative margin" rows={report.negative_margin} />
          <ObservedRates rows={report.observed_rates} average={report.average_rate_pct} />
        </>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <Input label="Payment ID" value={form.payment} onChange={set('payment')} />
        <Input label="Note" value={form.note} onChange={set('note')} />
        <Input label="Chargeback amount (₦)" inputMode="decimal" value={form.amount} onChange={set('amount')} />
        <Input label="Chargeback fee (₦)" inputMode="decimal" value={form.fee} onChange={set('fee')} />
        <Input label="Provider reference" value={form.ref} onChange={set('ref')} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Gate rpc="admin_mark_payment_settled"><Button size="md" variant="secondary" disabled={!ready}
          onClick={() => void record('admin_mark_payment_settled', { ...base, p_reason: form.note })}>Mark settled</Button></Gate>
        <Gate rpc="admin_record_chargeback"><Button size="md" variant="secondary" disabled={!ready || !form.amount || !form.ref}
          onClick={() => void record('admin_record_chargeback', { ...base, p_amount_minor: kobo(form.amount), p_fee_minor: kobo(form.fee), p_provider_ref: form.ref, p_note: form.note })}>Record chargeback</Button></Gate>
        <Gate rpc="admin_record_provider_fee_returned"><Button size="md" variant="secondary" disabled={!ready}
          onClick={() => void record('admin_record_provider_fee_returned', { ...base, p_reason: form.note })}>Provider returned its fee</Button></Gate>
      </div>
      {notice && <p className="text-xs text-muted-foreground">{notice}</p>}
      {problem && <MoneyProblemNotice problem={problem} />}
    </div>
  );
}
