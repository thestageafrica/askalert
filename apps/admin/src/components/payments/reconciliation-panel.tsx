'use client';

import { Gate } from '../gate';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { paymentHref } from '../../lib/payment-links';
import {
  SETTLEMENT_LABELS,
  settlementLines,
  settlementSentence,
  settlementTitle,
  settlementsSchema,
  vendorLine,
  type SettlementRow,
} from '../../lib/payout-reconciliation';
import { moneyProblem, type MoneyProblem } from '../../lib/money-errors';
import { MoneyProblemNotice } from '../money-problem';
import {
  EmptyState,
  ErrorState,
  FILTER_FIELD_CLASS,
  FilterChips,
  LoadingRows,
  Panel,
  StatusBadge,
} from '../admin-ui';

type Filter = 'attention' | 'matched' | 'all';
const FILTERS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'attention', label: 'Needs attention' },
  { value: 'matched', label: 'Matched' },
  { value: 'all', label: 'All' },
];

/** The payout's card in the release queue, or the payout ledger once it has left the queue. */
const showPayout = (id: string) =>
  (document.getElementById(`payout-${id}`) ?? document.getElementById('payout-ledger'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });

function Row({ row, settleAfterDays, onSettle }: { row: SettlementRow; settleAfterDays: number; onSettle: (row: SettlementRow, naira: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const naira = Number(amount);
  // Recording is money in to AskAlert; it never marks the vendor paid. A real split keeps the old meaning.
  const canSettle = row.split ? row.state === 'unsettled' || row.state === 'difference' : row.state !== 'matched';
  const bad = row.state === 'difference' || row.state === 'unsettled';
  return (
    <li className={cn('min-w-0 rounded-2xl border bg-card p-4 text-sm shadow-sm', bad ? 'border-warning/60' : 'border-border/70')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`settlement-${row.payment_id}`} className="min-w-0 font-extrabold">
          <Link href={paymentHref(row.payment_id)} className="inline-flex min-h-11 items-center underline">{settlementTitle(row)}</Link>
        </h3>
        <StatusBadge status={row.state}>{SETTLEMENT_LABELS[row.state]}</StatusBadge>
      </div>
      <dl className="mt-3 space-y-1 rounded-xl bg-card-muted/50 p-3 text-xs">
        {settlementLines(row).map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs font-semibold">{settlementSentence(row, settleAfterDays)}</p>
      <ul className="mt-2 border-t border-border/60 pt-1">
        {row.payouts.map((p) => (
          <li key={p.payout_id}>
            <a
              href={`#payout-${p.payout_id}`}
              onClick={(e) => {
                e.preventDefault();
                showPayout(p.payout_id);
              }}
              className="inline-flex min-h-11 items-center text-xs font-bold underline"
            >
              {vendorLine(p)}
            </a>
          </li>
        ))}
      </ul>
      {canSettle ? (
        <form
          className="mt-2 flex flex-wrap items-end gap-2 border-t border-border/60 pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!Number.isFinite(naira) || naira < 0) return;
            setBusy(true);
            await onSettle(row, naira);
            setBusy(false);
            setAmount('');
          }}
        >
          <label className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
            {row.split ? 'Amount on the provider statement (₦)' : row.by_hand ? 'Provider settled to AskAlert (₦), optional' : 'Provider settled to AskAlert (₦)'}
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className={cn(FILTER_FIELD_CLASS, 'mt-1 text-sm')}
            />
          </label>
          <Gate rpc="admin_record_provider_settlement"><Button type="submit" variant="secondary" loading={busy} disabled={amount === ''}>
            Record
          </Button></Gate>
        </form>
      ) : null}
    </li>
  );
}

export function ReconciliationPanel({ onDifferences }: { onDifferences?: (count: number) => void }) {
  const [filter, setFilter] = useState<Filter>('attention');
  const [data, setData] = useState<ReturnType<typeof settlementsSchema.parse> | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data: raw, error } = await adminRpc(sb, 'admin_provider_settlements', { p_state: filter });
    const parsed = settlementsSchema.safeParse(raw);
    if (error || !parsed.success) {
      setFailed(true);
      setData(null);
      return;
    }
    setFailed(false);
    setData(parsed.data);
    onDifferences?.(parsed.data.totals.differences);
  }, [filter, onDifferences]);

  useEffect(() => {
    void load();
  }, [load]);

  // Arriving from a payment: show every row and go to that one.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('payment')) setFilter('all');
  }, []);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('payment');
    if (id && data) document.getElementById(`settlement-${id}`)?.scrollIntoView({ block: 'center' });
  }, [data]);

  const [refused, setRefused] = useState<MoneyProblem | null>(null);
  const settle = async (row: SettlementRow, naira: number) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { error } = await adminRpc(sb, row.split ? 'admin_record_payout_settlement' : 'admin_record_provider_settlement', {
      p_payout_id: row.payout_id,
      p_amount_minor: Math.round(naira * 100),
    });
    setRefused(error ? moneyProblem(error.message) : null);
    await load();
  };

  return (
    <Panel
      id="reconciliation"
      title="Provider settlements: money Flutterwave owes AskAlert"
      description="One row per buyer payment. It shows what the buyer paid, what Flutterwave kept, and what Flutterwave owes AskAlert. Vendor payouts are in the cards above."
    >
      <div className="space-y-4">
        {refused ? <MoneyProblemNotice problem={refused} /> : null}
        {data ? (
          <dl className="grid grid-cols-3 gap-3 rounded-xl border border-border/60 bg-card-muted/40 p-3 text-xs">
            <div>
              <dt className="text-muted-foreground">Expected from Flutterwave</dt>
              <dd className="mt-0.5 text-sm font-extrabold tabular-nums">{formatNairaFromKobo(data.totals.expected_minor)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Settled</dt>
              <dd className="mt-0.5 text-sm font-extrabold tabular-nums">{formatNairaFromKobo(data.totals.settled_minor)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Different</dt>
              <dd className={cn('mt-0.5 text-sm font-extrabold tabular-nums', data.totals.differences ? 'text-danger' : '')}>
                {data.totals.differences}
              </dd>
            </div>
          </dl>
        ) : null}
        <FilterChips label="Show" value={filter} options={FILTERS} onChange={setFilter} />
        {failed ? <ErrorState message="Could not load the provider settlements." onRetry={() => void load()} /> : null}
        {data === null && !failed ? <LoadingRows rows={2} label="Loading provider settlements" /> : null}
        {data && data.rows.length === 0 ? <EmptyState title="Nothing here" description="No payments in this view." /> : null}
        {data && data.rows.length > 0 ? (
          <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 xl:grid-cols-2">
            {data.rows.map((r) => (
              <Row key={`${r.payment_id}:${r.payout_id}`} row={r} settleAfterDays={data.settle_after_days} onSettle={settle} />
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}
