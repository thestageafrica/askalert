'use client';

import { countOf } from '@askalert/core';
import { RecordCode, useRecordCodes, RecordPeople, useRecordPeople, type RecordPeopleIds } from '../record-code';
import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { fetchAdminPayouts, type AdminPayoutRow } from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatNairaFromKobo } from '../../lib/format-naira';
import type { PaymentRow } from '../../lib/payment-page';
import { PaymentLink, usePaymentLinks } from './payment-links';
import { csvCell, feeChangeText, handlerLabel, methodLabel, type HandlingMap } from '../../lib/payout-handling';
import { fetchPayoutHandling } from '../../lib/fetch-payout-handling';
import { Button } from '@askalert/ui';
import { textMatches, useSearchText, useUrlFilter, withinRange, ADMIN_RANGES } from '../url-filters';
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

function downloadCsv(rows: readonly AdminPayoutRow[], handling: HandlingMap, peopleOf: (id: string | null) => RecordPeopleIds | null) {
  const head = ['Payout', 'Vendor user ID', 'Amount (NGN)', 'Status', 'Method', 'Handled by', 'Handled at', 'Bank reference', 'Created', 'Paid', 'Fee change'];
  const lines = rows.map((r) => {
    const h = handling[r.id];
    return [r.id, peopleOf(r.vendor_profile_id)?.person ?? '', (r.amount_minor / 100).toFixed(2), r.status, methodLabel(h), handlerLabel(h), h?.handled_at ?? '', h?.bank_reference ?? '', r.created_at, r.paid_at ?? '', feeChangeText(h) ?? '']
      .map(csvCell)
      .join(',');
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([[head.map(csvCell).join(','), ...lines].join('\r\n')], { type: 'text/csv' }));
  link.download = `payouts-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

const columns = (handling: HandlingMap, payments: Record<string, PaymentRow[]> | null): ReadonlyArray<Column<AdminPayoutRow>> => [
  {
    key: 'payment',
    header: 'Payment',
    cell: (r) => (payments?.[r.id] ?? []).map((p) => <PaymentLink key={p.id} row={p} />),
  },
  {
    key: 'amount',
    header: 'Amount',
    primary: true,
    cell: (r) => <span className="font-extrabold tabular-nums">{formatNairaFromKobo(r.amount_minor)}</span>,
  },
  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
  { key: 'method', header: 'Method', cell: (r) => <span className="text-xs">{r.status === 'pending' ? '—' : methodLabel(handling[r.id])}</span> },
  { key: 'handler', header: 'Handled by', cell: (r) => <span className="text-xs">{r.status === 'pending' ? '—' : handlerLabel(handling[r.id])}</span> },
  { key: 'fee', header: 'Fee change', cell: (r) => <span className="text-xs">{feeChangeText(handling[r.id]) ?? '—'}</span> },
  { key: 'vendor', header: 'Vendor', cell: (r) => <span className="flex flex-col"><RecordCode id={r.vendor_profile_id} /><RecordPeople id={r.vendor_profile_id} /></span> },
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
  const [q, setQ] = useSearchText();
  const [range, setRange] = useUrlFilter('range');
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [handling, setHandling] = useState<HandlingMap>({});
  const payments = usePaymentLinks('payout', (rows ?? []).map((r) => r.id));
  const codeOf = useRecordCodes((rows ?? []).map((r) => r.vendor_profile_id));
  const peopleOf = useRecordPeople((rows ?? []).map((r) => r.vendor_profile_id));
  const filter: string | null = statusParam || null;

  useEffect(() => {
    const client = rpcClient();
    if (!client) return;
    setRows(null);
    void fetchAdminPayouts(client, filter)
      .then((result) => {
        setFailed(false);
        setRows(result.rows);
        void fetchPayoutHandling(result.rows.map((r) => r.id)).then(setHandling);
        setTotal(result.total);
        if (!filter) onTotal?.(result.total);
      })
      .catch(() => {
        setFailed(true);
        setRows([]);
      });
  }, [filter, attempt, onTotal]);

  const shown = (rows ?? []).filter(
    (row) => withinRange(row.created_at, range) && textMatches(q, [row.vendor_profile_id, codeOf(row.vendor_profile_id), row.failure_reason]),
  );
  const active = q !== '' || range !== '';

  return (
    <Panel id="payout-ledger" title="Payout ledger" description={`Vendor payouts, paid by AskAlert. ${countOf(total, 'row')}.`}>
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
            <SearchField value={q} onChange={setQ} placeholder="Vendor ID or failure reason" />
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
        <Button type="button" variant="secondary" disabled={shown.length === 0} onClick={() => downloadCsv(shown, handling, peopleOf)}>
          Export CSV
        </Button>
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
          <DataTable caption="Payout ledger" columns={columns(handling, payments)} rows={shown} rowKey={(r) => r.id} />
        )}
      </div>
    </Panel>
  );
}
