'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, cn } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { RECON_LABELS, reconProblem, reconSchema, type ReconRow } from '../../lib/payout-reconciliation';

type Filter = 'attention' | 'matched' | 'all';
const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'attention', label: 'Needs attention' },
  { value: 'matched', label: 'Matched' },
  { value: 'all', label: 'All' },
];

function Row({ row, onRetry, onSettle }: { row: ReconRow; onRetry: (id: string) => Promise<void>; onSettle: (id: string, naira: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const naira = Number(amount);
  const canSettle = row.method === 'direct_split' && (row.state === 'unsettled' || row.state === 'difference');
  const problem = reconProblem(row.last_error_code);
  const bad = row.state === 'difference' || row.state === 'failed' || row.state === 'unsettled';
  return (
    <li className={cn('min-w-0 rounded-xl border bg-card p-4 text-sm', bad ? 'border-warning/60' : 'border-border')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-all font-mono text-xs text-muted-foreground">{row.reference ?? row.payout_id}</p>
        <span className={cn('rounded-full px-3 py-1 text-xs font-bold', bad ? 'bg-warning/20' : 'bg-card-muted')}>{RECON_LABELS[row.state]}</span>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-3 text-xs">
        <div>
          <dt className="text-muted-foreground">Expected</dt>
          <dd className="font-extrabold tabular-nums">{formatNairaFromKobo(row.expected_minor)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Settled</dt>
          <dd className="font-extrabold tabular-nums">{row.settled_minor === null ? 'Not yet' : formatNairaFromKobo(row.settled_minor)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Difference</dt>
          <dd className={cn('font-extrabold tabular-nums', row.difference_minor ? 'text-destructive' : '')}>
            {row.difference_minor === null ? '-' : formatNairaFromKobo(row.difference_minor)}
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        {row.stage?.replaceAll('_', ' ') ?? 'payout'} · {row.method === 'transfer' ? 'sent by transfer' : 'split at payment'}
        {row.attempts > 0 ? ` · ${row.attempts} attempt${row.attempts === 1 ? '' : 's'}` : ''}
      </p>
      {problem ? <p className="mt-1 text-xs text-destructive">{problem}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {row.booking_id ? (
          <Link href={`/bookings/detail/?id=${encodeURIComponent(row.booking_id)}`} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-semibold">
            Open the booking
          </Link>
        ) : null}
        {row.state === 'failed' ? (
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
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
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!Number.isFinite(naira) || naira < 0) return;
            setBusy(true);
            await onSettle(row.payout_id, naira);
            setBusy(false);
            setAmount('');
          }}
        >
          <label className="min-w-0 flex-1 text-xs text-muted-foreground">
            Amount on the provider statement (₦)
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"
            />
          </label>
          <Button type="submit" variant="secondary" className="min-h-11" loading={busy} disabled={amount === ''}>
            Record
          </Button>
        </form>
      ) : null}
    </li>
  );
}

export function ReconciliationPanel() {
  const [filter, setFilter] = useState<Filter>('attention');
  const [data, setData] = useState<ReturnType<typeof reconSchema.parse> | null>(null);
  const [failed, setFailed] = useState(false);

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
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const retry = async (id: string) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    await adminRpc(sb, 'admin_retry_payout', { p_payout_id: id });
    await load();
  };

  const settle = async (id: string, naira: number) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    await adminRpc(sb, 'admin_record_payout_settlement', { p_payout_id: id, p_amount_minor: Math.round(naira * 100) });
    await load();
  };

  return (
    <section className="space-y-4" aria-labelledby="recon-title">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-4 sm:p-6">
        <h2 id="recon-title" className="text-2xl font-extrabold tracking-tight">
          Reconciliation
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">What we expected to pay out against what the provider settled. Differences and unsettled payouts come first.</p>
        {data ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Expected <strong className="text-foreground">{formatNairaFromKobo(data.totals.expected_minor)}</strong> · settled{' '}
            <strong className="text-foreground">{formatNairaFromKobo(data.totals.settled_minor)}</strong> ·{' '}
            <strong className={data.totals.differences ? 'text-destructive' : 'text-foreground'}>{data.totals.differences} different</strong>
          </p>
        ) : null}
      </header>
      <div role="tablist" aria-label="Show" className="flex w-full min-w-0 gap-1 rounded-2xl bg-card-muted p-1">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={cn('min-h-11 min-w-0 flex-1 truncate rounded-xl px-1 text-xs font-bold sm:text-sm', filter === f.value ? 'bg-card shadow-sm' : 'text-muted-foreground')}
          >
            {f.label}
          </button>
        ))}
      </div>
      {failed ? <p role="alert" className="text-sm text-destructive">Could not load the reconciliation. Try again.</p> : null}
      {data === null && !failed ? <div className="h-24 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" /> : null}
      {data && data.rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing here.</p> : null}
      {data && data.rows.length > 0 ? (
        <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
          {data.rows.map((r) => (
            <Row key={r.payout_id} row={r} onRetry={retry} onSettle={settle} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
