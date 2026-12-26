'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, cn } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { RECON_LABELS, reconProblem, reconSchema, reconRoute, reconWaiting, type ReconRow } from '../../lib/payout-reconciliation';
import { handlingText, type HandlingMap } from '../../lib/payout-handling';
import { fetchPayoutHandling } from '../../lib/fetch-payout-handling';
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

function Row({ row, handling, settleAfterDays, onRetry, onSettle }: { row: ReconRow; handling: HandlingMap; settleAfterDays: number | undefined; onRetry: (id: string) => Promise<void>; onSettle: (row: ReconRow, naira: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const naira = Number(amount);
  // Recording is money in to AskAlert; it never marks the vendor paid. A real split keeps the old meaning.
  const canSettle = row.split
    ? row.state === 'unsettled' || row.state === 'difference'
    : row.state !== 'matched' && row.status !== 'failed';
  const byHand = row.state === 'paid_by_hand';
  const problem = reconProblem(row.last_error_code);
  const bad = row.state === 'difference' || row.state === 'failed' || row.state === 'unsettled';
  return (
    <li className={cn('min-w-0 rounded-2xl border bg-card p-4 text-sm shadow-sm', bad ? 'border-warning/60' : 'border-border/70')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-all font-mono text-[11px] text-muted-foreground">{row.reference ?? row.payout_id}</p>
        <StatusBadge status={row.state}>{RECON_LABELS[row.state]}</StatusBadge>
      </div>
      {byHand ? null : (
      <dl className="mt-3 grid grid-cols-3 gap-3 rounded-xl bg-card-muted/50 p-3 text-xs">
        <div>
          <dt className="text-muted-foreground">Expected</dt>
          <dd className="mt-0.5 text-sm font-extrabold tabular-nums">{formatNairaFromKobo(row.expected_minor)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Settled</dt>
          <dd className="mt-0.5 text-sm font-extrabold tabular-nums">
            {row.settled_minor === null ? 'Not yet' : formatNairaFromKobo(row.settled_minor)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Difference</dt>
          <dd className={cn('mt-0.5 text-sm font-extrabold tabular-nums', row.difference_minor ? 'text-danger' : '')}>
            {row.difference_minor === null ? '-' : formatNairaFromKobo(row.difference_minor)}
          </dd>
        </div>
      </dl>
      )}
      {row.status !== 'pending' && !row.split ? <p className="mt-2 text-xs">{handlingText(handling[row.payout_id])}</p> : null}
      <p className="mt-2 text-xs capitalize text-muted-foreground">
        {row.stage?.replaceAll('_', ' ') ?? 'payout'} · {reconRoute(row)}
        {row.attempts > 0 ? ` · ${row.attempts} attempt${row.attempts === 1 ? '' : 's'}` : ''}
      </p>
      <p className="mt-2 text-xs font-semibold">{reconWaiting(row, settleAfterDays)}</p>
      {problem ? <p className="mt-1 text-xs font-semibold text-danger">{problem}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {row.booking_id ? (
          <Link
            href={`/bookings/detail/?id=${encodeURIComponent(row.booking_id)}`}
            className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            Open the booking
          </Link>
        ) : null}
        {row.state === 'failed' ? (
          <Button
            type="button"
            variant="secondary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              await onRetry(row.payout_id);
              setBusy(false);
            }}
          >
            Try again
          </Button>
        ) : null}
      </div>
      {canSettle ? (
        <form
          className="mt-3 flex flex-wrap items-end gap-2 border-t border-border/60 pt-3"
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
            {row.split ? 'Amount on the provider statement (₦)' : byHand ? 'Provider settled to AskAlert (₦), optional' : 'Provider settled to AskAlert (₦)'}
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
          <Button type="submit" variant="secondary" loading={busy} disabled={amount === ''}>
            Record
          </Button>
        </form>
      ) : null}
    </li>
  );
}

export function ReconciliationPanel({ onDifferences }: { onDifferences?: (count: number) => void }) {
  const [filter, setFilter] = useState<Filter>('attention');
  const [data, setData] = useState<ReturnType<typeof reconSchema.parse> | null>(null);
  const [failed, setFailed] = useState(false);
  const [handling, setHandling] = useState<HandlingMap>({});

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data: raw, error } = await adminRpc(sb, 'admin_payout_reconciliation', { p_state: filter });
    const parsed = reconSchema.safeParse(raw);
    if (error || !parsed.success) {
      setFailed(true);
      setData(null);
      return;
    }
    setFailed(false);
    setData(parsed.data);
    void fetchPayoutHandling(parsed.data.rows.map((r) => r.payout_id)).then(setHandling);
    onDifferences?.(parsed.data.totals.differences);
  }, [filter, onDifferences]);

  useEffect(() => {
    void load();
  }, [load]);

  const [refused, setRefused] = useState<MoneyProblem | null>(null);
  const act = async (fn: string, args: Record<string, unknown>) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { error } = await adminRpc(sb, fn, args);
    setRefused(error ? moneyProblem(error.message) : null);
    await load();
  };
  const retry = (id: string) => act('admin_retry_payout', { p_payout_id: id });

  const settle = (row: ReconRow, naira: number) =>
    act(row.split ? 'admin_record_payout_settlement' : 'admin_record_provider_settlement', {
      p_payout_id: row.payout_id,
      p_amount_minor: Math.round(naira * 100),
    });

  return (
    <Panel
      id="reconciliation"
      title="Reconciliation"
      description="What Flutterwave should settle to AskAlert against what it did. Differences and unsettled payments come first."
    >
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          AskAlert collects each payment and pays the vendor itself. “Provider settled to AskAlert” records money in against the
          provider statement; it does not pay the vendor. Pay vendors from the release queue.
        </p>
        {refused ? <MoneyProblemNotice problem={refused} /> : null}
        {data ? (
          <dl className="grid grid-cols-3 gap-3 rounded-xl border border-border/60 bg-card-muted/40 p-3 text-xs">
            <div>
              <dt className="text-muted-foreground">Expected</dt>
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
        {failed ? <ErrorState message="Could not load the reconciliation." onRetry={() => void load()} /> : null}
        {data === null && !failed ? <LoadingRows rows={2} label="Loading reconciliation" /> : null}
        {data && data.rows.length === 0 ? <EmptyState title="Nothing here" description="No payouts in this view." /> : null}
        {data && data.rows.length > 0 ? (
          <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 xl:grid-cols-2">
            {data.rows.map((r) => (
              <Row key={r.payout_id} row={r} handling={handling} settleAfterDays={data.settle_after_days} onRetry={retry} onSettle={settle} />
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}
