'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { STATE_LABELS, accountLabel, ledgerBalanced, queueSchema, type QueueRow } from '../../lib/release-queue';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FILTER_FIELD_CLASS,
  FilterChips,
  LoadingRows,
  Notice,
  Panel,
  StatusBadge,
} from '../admin-ui';

type Filter = 'all' | 'ready' | 'frozen' | 'failed';
type ReleaseFn = 'admin_release_payout' | 'admin_retry_payout';

const FILTER_OPTIONS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'ready', label: 'Ready' },
  { value: 'frozen', label: 'Stopped by an issue' },
  { value: 'failed', label: 'Failed' },
];

function Row({ row, mode, onDone }: { row: QueueRow; mode: string; onDone: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState<ReleaseFn | null>(null);

  const act = async (fn: ReleaseFn) => {
    const sb = adminBrowserClient();
    if (!sb) {
      setError('Sign in required.');
      setAsking(null);
      return;
    }
    setBusy(true);
    setError(null);
    const args = fn === 'admin_release_payout' ? { p_payout_id: row.id, p_note: note.trim() } : { p_payout_id: row.id };
    const { data, error: rpcError } = await adminRpc(sb, fn, args);
    setBusy(false);
    setAsking(null);
    if (rpcError) {
      setError(
        rpcError.message.includes('payout_frozen')
          ? 'A reported issue is open on this booking.'
          : rpcError.message.includes('not_eligible')
            ? 'The booking has not reached the stage that releases this payout.'
            : rpcError.message.includes('permission_denied')
              ? 'Only operations or super admins can release payouts.'
              : 'Could not do that. Try again.',
      );
      return;
    }
    if ((data as { reason?: string } | null)?.reason === 'below_minimum') {
      onDone('Not sent: it is below the minimum payout and goes out with the next one. The vendor has been told.');
      return;
    }
    onDone(fn === 'admin_release_payout' ? 'Payout released. The vendor has been told.' : 'Payout is ready to release again.');
  };

  const balanced = ledgerBalanced(row);

  return (
    <li className="min-w-0 rounded-2xl border border-border/70 bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-extrabold">{row.vendor_name ?? 'Vendor'}</p>
          <p className="text-xs capitalize text-muted-foreground">{row.stage?.replaceAll('_', ' ') ?? 'payout'}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <p className="text-xl font-extrabold tabular-nums">{formatNairaFromKobo(row.net_minor)}</p>
          <StatusBadge status={row.state}>{STATE_LABELS[row.state]}</StatusBadge>
        </div>
      </div>
      {row.reference ? <p className="mt-2 break-all font-mono text-[11px] text-muted-foreground">{row.reference}</p> : null}
      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs tabular-nums">
        <div><dt className="text-muted-foreground">Gross</dt><dd className="font-semibold">{formatNairaFromKobo(row.gross_minor)}</dd></div>
        <div><dt className="text-muted-foreground">{row.fee_estimated ? 'Payout fee (expected)' : 'Payout fee'}</dt><dd className="font-semibold">{formatNairaFromKobo(row.payout_fee_minor)}</dd></div>
        <div><dt className="text-muted-foreground">Net to vendor</dt><dd className="font-semibold">{formatNairaFromKobo(row.net_minor)}</dd></div>
      </dl>
      {row.below_minimum ? <p className="mt-1 text-xs font-semibold text-muted-foreground">Below the minimum payout: it goes out with the vendor&apos;s next payout.</p> : null}
      {row.sent_with_another ? <p className="mt-1 text-xs font-semibold text-muted-foreground">Sent inside a later payout.</p> : null}
      {row.carried_in_minor ? <p className="mt-1 text-xs text-muted-foreground">Includes {formatNairaFromKobo(row.carried_in_minor)} carried over.</p> : null}
      {row.failure_reason ? <p className="mt-1 text-xs font-semibold text-danger">Failed: {row.failure_reason}</p> : null}

      <div className="mt-3 overflow-x-auto rounded-xl border border-border/60 aa-scroll">
        <table className="w-full min-w-[18rem] text-xs">
          <caption className="sr-only">Ledger lines for this payment</caption>
          <thead>
            <tr className="bg-card-muted/50 text-left text-muted-foreground">
              <th className="px-3 py-2 font-bold">Ledger line</th>
              <th className="px-3 py-2 text-right font-bold">In</th>
              <th className="px-3 py-2 text-right font-bold">Out</th>
            </tr>
          </thead>
          <tbody>
            {row.ledger.map((l, i) => (
              <tr key={i} className="border-t border-border/50">
                <td className="px-3 py-2">{accountLabel(l.account)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.debit_minor ? formatNairaFromKobo(l.debit_minor) : ''}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.credit_minor ? formatNairaFromKobo(l.credit_minor) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={`mt-1.5 text-xs font-semibold ${balanced ? 'text-muted-foreground' : 'text-danger'}`}>
        {balanced ? 'The ledger lines add up.' : 'The ledger lines do not add up. Do not release; check the booking.'}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {row.booking_id ? (
          <Link
            href={`/bookings/detail/?id=${encodeURIComponent(row.booking_id)}`}
            className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            Open the booking
          </Link>
        ) : null}
        {row.state === 'ready' ? (
          <>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional)"
              aria-label="Release note"
              className={`${FILTER_FIELD_CLASS} min-w-40 flex-1 text-sm`}
            />
            <Button type="button" disabled={!balanced} onClick={() => setAsking('admin_release_payout')}>
              Release payout
            </Button>
          </>
        ) : null}
        {row.state === 'failed' ? (
          <Button type="button" variant="secondary" onClick={() => setAsking('admin_retry_payout')}>
            Try again
          </Button>
        ) : null}
      </div>
      {row.state === 'waiting' && mode === 'automatic' ? (
        <p className="mt-2 text-xs text-muted-foreground">Release is automatic: this goes out by itself once the booking is done.</p>
      ) : null}
      {error ? <Notice tone="danger" className="mt-3">{error}</Notice> : null}

      <ConfirmDialog
        open={asking !== null}
        busy={busy}
        title={asking === 'admin_release_payout' ? 'Release this payout?' : 'Make this payout ready again?'}
        description={
          asking === 'admin_release_payout'
            ? `${formatNairaFromKobo(row.net_minor)} goes to ${row.vendor_name ?? 'the vendor'} (${formatNairaFromKobo(row.gross_minor)} less a ${formatNairaFromKobo(row.payout_fee_minor)} payout fee). The vendor is told straight away.`
            : 'It keeps the same reference, so it cannot pay twice.'
        }
        confirmLabel={asking === 'admin_release_payout' ? 'Release payout' : 'Make ready'}
        onCancel={() => setAsking(null)}
        onConfirm={() => asking && void act(asking)}
      />
    </li>
  );
}

export function ReleaseQueue({ onCounts }: { onCounts?: (counts: { ready: number; frozen: number; failed: number }) => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [mode, setMode] = useState('manual');
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data, error } = await adminRpc(sb, 'admin_list_release_queue', { p_state: filter });
    const parsed = queueSchema.safeParse(data);
    if (error || !parsed.success) {
      setFailed(true);
      setRows([]);
      return;
    }
    setFailed(false);
    setMode(parsed.data.release_mode ?? 'manual');
    setRows(parsed.data.rows);
    if (filter === 'all') {
      const count = (state: QueueRow['state']) => parsed.data.rows.filter((r) => r.state === state).length;
      onCounts?.({ ready: count('ready'), frozen: count('frozen'), failed: count('failed') });
    }
  }, [filter, onCounts]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <Panel
      id="release-queue"
      title="Payouts to release"
      description={
        <>
          Release mode is <strong>{mode === 'automatic' ? 'automatic' : 'manual'}</strong> (change it in Settings, Booking
          rules). Check the ledger lines, then release. A payout with an open issue cannot be released.
        </>
      }
    >
      <div className="space-y-4">
        <FilterChips label="Show payouts" value={filter} options={FILTER_OPTIONS} onChange={setFilter} />
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {failed ? (
          <ErrorState message="Could not load the payouts." onRetry={() => void reload()} />
        ) : rows === null ? (
          <LoadingRows rows={2} label="Loading payouts" />
        ) : rows.length === 0 ? (
          <EmptyState title="Nothing to release" description="Payouts that need a decision show up here." />
        ) : (
          <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 2xl:grid-cols-2">
            {rows.map((r) => (
              <Row
                key={r.id}
                row={r}
                mode={mode}
                onDone={(m) => {
                  setNotice(m);
                  void reload();
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
