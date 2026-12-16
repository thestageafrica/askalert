'use client';

import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { fetchAdminPayouts, type AdminPayoutRow } from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { textMatches, useUrlFilter, withinRange, ADMIN_RANGES } from '../url-filters';
import {
  DataTable,
  EmptyState,
  ErrorState,
  FILTER_FIELD_CLASS,
  FilterBar,
  FilterChips,
  LoadingRows,
  Panel,
  SearchField,
  StatusBadge,
  type Column,
} from '../admin-ui';

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

const STATUS_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'paid', label: 'Paid' },
  { value: 'failed', label: 'Failed' },
] as const;

const when = (iso: string) => new Date(iso).toLocaleString('en-NG');

const COLUMNS: ReadonlyArray<Column<AdminPayoutRow>> = [
  {
    key: 'amount',
    header: 'Amount',
    primary: true,
    cell: (r) => <span className="font-extrabold tabular-nums">{formatNairaFromKobo(r.amount_minor)}</span>,
  },
  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
  { key: 'vendor', header: 'Vendor', cell: (r) => <span className="font-mono text-xs">{r.vendor_profile_id.slice(0, 8)}…</span> },
  {
    key: 'note',
    header: 'Note',
    cell: (r) => (r.failure_reason ? <span className="text-danger">{r.failure_reason}</span> : <span className="text-muted-foreground">—</span>),
  },
  { key: 'created', header: 'Created', cell: (r) => <span className="text-xs text-muted-foreground">{when(r.created_at)}</span> },
  {
    key: 'paid',
    header: 'Paid',
    hideOnMobile: true,
    cell: (r) => <span className="text-xs text-muted-foreground">{r.paid_at ? when(r.paid_at) : '—'}</span>,
  },
];

export function PayoutsView({ onTotal }: { onTotal?: (total: number) => void }) {
  const [rows, setRows] = useState<AdminPayoutRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [statusParam, setStatusParam] = useUrlFilter('status');
  const [q, setQ] = useUrlFilter('q');
  const [range, setRange] = useUrlFilter('range');
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const filter: string | null = statusParam || null;

  useEffect(() => {
    const client = rpcClient();
    if (!client) return;
    setRows(null);
    void fetchAdminPayouts(client, filter)
      .then((result) => {
        setFailed(false);
        setRows(result.rows);
        setTotal(result.total);
        if (!filter) onTotal?.(result.total);
      })
      .catch(() => {
        setFailed(true);
        setRows([]);
      });
  }, [filter, attempt, onTotal]);

  const shown = (rows ?? []).filter(
    (row) => withinRange(row.created_at, range) && textMatches(q, [row.vendor_profile_id, row.failure_reason]),
  );
  const active = q !== '' || range !== '';

  return (
    <Panel id="payout-ledger" title="Payout ledger" description={`Vendor share ledger from DIRECT_SPLIT charges. ${total} rows.`}>
      <div className="space-y-4">
        <FilterChips label="Payout status" value={statusParam} options={STATUS_OPTIONS} onChange={setStatusParam} />
        <FilterBar
          summary={rows === null ? 'Loading…' : active ? `Showing ${shown.length} of ${rows.length}` : `${rows.length} in total`}
          onClear={
            active
              ? () => {
                  setQ('');
                  setRange('');
                }
              : null
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <SearchField value={q} onChange={setQ} placeholder="Vendor id or failure reason" />
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Date
              <select value={range} onChange={(e) => setRange(e.target.value)} className={FILTER_FIELD_CLASS}>
                {ADMIN_RANGES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </FilterBar>
        {failed ? (
          <ErrorState message="The payouts could not be loaded." onRetry={() => setAttempt((n) => n + 1)} />
        ) : rows === null ? (
          <LoadingRows label="Loading payouts" />
        ) : shown.length === 0 ? (
          <EmptyState
            title={rows.length === 0 ? 'No payouts yet' : 'No payouts match these filters'}
            description={rows.length === 0 ? 'Vendor payouts appear here once bookings are paid.' : 'Try a different status, search or date.'}
          />
        ) : (
          <DataTable caption="Payout ledger" columns={COLUMNS} rows={shown} rowKey={(r) => r.id} />
        )}
      </div>
    </Panel>
  );
}
