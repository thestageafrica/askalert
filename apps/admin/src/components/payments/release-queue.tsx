'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { STATE_LABELS, accountLabel, ledgerBalanced, queueSchema, type QueueRow } from '../../lib/release-queue';

type Filter = 'all' | 'ready' | 'frozen' | 'failed';

function Row({ row, mode, onDone }: { row: QueueRow; mode: string; onDone: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const act = async (fn: 'admin_release_payout' | 'admin_retry_payout') => {
    const question = fn === 'admin_release_payout'
      ? `Release ${formatNairaFromKobo(row.amount_minor)} to ${row.vendor_name ?? 'the vendor'}?`
      : 'Make this payout ready to release again? It keeps the same reference, so it cannot pay twice.';
    if (!window.confirm(question)) return;
    const sb = adminBrowserClient();
    if (!sb) { setError('Sign in required.'); return; }
    setBusy(true);
    setError(null);
    const args = fn === 'admin_release_payout' ? { p_payout_id: row.id, p_note: note.trim() } : { p_payout_id: row.id };
    const { error: rpcError } = await adminRpc(sb, fn, args);
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message.includes('payout_frozen') ? 'A reported issue is open on this booking.'
        : rpcError.message.includes('not_eligible') ? 'The booking has not reached the stage that releases this payout.'
        : rpcError.message.includes('permission_denied') ? 'Only operations or super admins can release payouts.'
        : 'Could not do that. Try again.');
      return;
    }
    onDone(fn === 'admin_release_payout' ? 'Payout released. The vendor has been told.' : 'Payout is ready to release again.');
  };

  return (
    <li className="rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">
          {row.vendor_name ?? 'Vendor'} · {row.stage?.replaceAll('_', ' ') ?? 'payout'} · {formatNairaFromKobo(row.amount_minor)}
        </p>
        <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold">{STATE_LABELS[row.state]}</span>
      </div>
      {row.reference ? <p className="mt-1 font-mono text-xs text-muted-foreground">{row.reference}</p> : null}
      {row.failure_reason ? <p className="mt-1 text-xs text-destructive">Failed: {row.failure_reason}</p> : null}

      <table className="mt-3 w-full text-xs">
        <caption className="sr-only">Ledger lines for this payment</caption>
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1 pr-2 font-semibold">Ledger line</th>
            <th className="py-1 pr-2 text-right font-semibold">In</th>
            <th className="py-1 text-right font-semibold">Out</th>
          </tr>
        </thead>
        <tbody>
          {row.ledger.map((l, i) => (
            <tr key={i} className="border-t border-border/50">
              <td className="py-1 pr-2">{accountLabel(l.account)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{l.debit_minor ? formatNairaFromKobo(l.debit_minor) : ''}</td>
              <td className="py-1 text-right tabular-nums">{l.credit_minor ? formatNairaFromKobo(l.credit_minor) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={`mt-1 text-xs ${ledgerBalanced(row) ? 'text-muted-foreground' : 'text-destructive'}`}>
        {ledgerBalanced(row) ? 'The ledger lines add up.' : 'The ledger lines do not add up. Do not release; check the booking.'}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {row.booking_id ? (
          <Link href={`/bookings/detail/?id=${encodeURIComponent(row.booking_id)}`} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-semibold">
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
              className="min-h-11 flex-1 rounded-lg border border-border bg-background px-3 text-sm"
            />
            <Button type="button" className="min-h-11" loading={busy} disabled={!ledgerBalanced(row)} onClick={() => void act('admin_release_payout')}>
              Release payout
            </Button>
          </>
        ) : null}
        {row.state === 'failed' ? (
          <Button type="button" className="min-h-11" variant="secondary" loading={busy} onClick={() => void act('admin_retry_payout')}>
            Try again
          </Button>
        ) : null}
      </div>
      {row.state === 'waiting' && mode === 'automatic' ? (
        <p className="mt-2 text-xs text-muted-foreground">Release is automatic: this goes out by itself once the booking is done.</p>
      ) : null}
      {error ? <p className="mt-2 text-sm text-destructive" role="alert">{error}</p> : null}
    </li>
  );
}

export function ReleaseQueue() {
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
    if (error || !parsed.success) { setFailed(true); setRows([]); return; }
    setFailed(false);
    setMode(parsed.data.release_mode ?? 'manual');
    setRows(parsed.data.rows);
  }, [filter]);

  useEffect(() => { void reload(); }, [reload]);

  return (
    <section className="space-y-4" aria-labelledby="release-queue">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h2 id="release-queue" className="text-2xl font-extrabold tracking-tight">Payouts to release</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Release mode is <strong>{mode === 'automatic' ? 'automatic' : 'manual'}</strong> (change it in Settings, Booking rules).
          Check the ledger lines, then release. A payout with an open issue cannot be released.
        </p>
      </header>
      <div className="flex flex-wrap gap-2">
        {(['all', 'ready', 'frozen', 'failed'] as const).map((f) => (
          <Button key={f} type="button" className="min-h-11" variant={filter === f ? 'primary' : 'ghost'} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'ready' ? 'Ready' : f === 'frozen' ? 'Stopped by an issue' : 'Failed'}
          </Button>
        ))}
      </div>
      {notice ? <p className="text-sm text-muted-foreground" role="status">{notice}</p> : null}
      {failed ? <p className="text-sm text-destructive" role="alert">Could not load the payouts. Try again.</p> : null}
      {rows === null ? (
        <div className="h-24 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
      ) : rows.length === 0 && !failed ? (
        <p className="text-sm text-muted-foreground">Nothing to release.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => <Row key={r.id} row={r} mode={mode} onDone={(m) => { setNotice(m); void reload(); }} />)}
        </ul>
      )}
    </section>
  );
}
