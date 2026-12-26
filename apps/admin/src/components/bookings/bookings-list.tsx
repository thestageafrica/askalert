'use client';

import { RecordCode } from '../record-code';
import { useEffect, useMemo, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { Input, Select } from '@askalert/ui';
import { BOOKING_STAGES, fetchAdminBookings, stageText, type AdminBookingRow } from '../../lib/bookings-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { useSearchText, useUrlFilter } from '../url-filters';
import {
  DataTable,
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingRows,
  PageHeader,
  SearchField,
  StatGrid,
  StatTile,
  StatusBadge,
  type Column,
} from '../admin-ui';
import { PaymentLink, usePaymentLinks } from '../payments/payment-links';

const when = (iso: string) => new Date(iso).toLocaleString('en-NG');

const COLUMNS: ReadonlyArray<Column<AdminBookingRow>> = [
  {
    key: 'booking',
    header: 'Booking',
    primary: true,
    cell: (r) => (
      <span className="flex flex-col">
        <span>{r.category_name ?? r.category_slug ?? 'Booking'}</span>
        <span className="font-mono text-[11px] font-normal text-muted-foreground"></span>
        <RecordCode id={r.id} />
      </span>
    ),
  },
  {
    key: 'stage',
    header: 'Stage',
    cell: (r) => (
      <span className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={r.disputed ? 'disputed' : r.current_stage}>{stageText(r.current_stage)}</StatusBadge>
        {r.disputed && r.current_stage !== 'disputed' ? <StatusBadge tone="danger">Disputed</StatusBadge> : null}
      </span>
    ),
  },
  { key: 'total', header: 'Total', align: 'right', cell: (r) => (r.total_minor != null ? formatNairaFromKobo(r.total_minor) : '—') },
  {
    key: 'visit',
    header: 'Visit',
    cell: (r) =>
      r.visit_scheduled_at ? (
        <span className="flex flex-col text-xs">
          <span>{when(r.visit_scheduled_at)}</span>
          {r.visit_change_count ? <span className="text-muted-foreground">moved {r.visit_change_count}×</span> : null}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    key: 'payouts',
    header: 'Payouts',
    cell: (r) =>
      r.payouts_frozen ? (
        <StatusBadge status="frozen">Frozen</StatusBadge>
      ) : r.payouts_pending ? (
        <StatusBadge tone="warning">{r.payouts_pending} pending</StatusBadge>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    key: 'noshow',
    header: 'Missed visit',
    hideOnMobile: true,
    cell: (r) => (r.noshow_outcome ? <StatusBadge tone="warning">{stageText(r.noshow_outcome)}</StatusBadge> : <span className="text-muted-foreground">—</span>),
  },
  { key: 'created', header: 'Created', cell: (r) => <span className="text-xs text-muted-foreground">{when(r.created_at)}</span> },
];

export function BookingsList() {
  const [stage, setStage] = useUrlFilter('stage');
  const [q, setQ] = useSearchText();
  const [from, setFrom] = useUrlFilter('from');
  const [to, setTo] = useUrlFilter('to');
  const [rows, setRows] = useState<AdminBookingRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const client = adminBrowserClient() as unknown as AdminRpcClient | null;
    if (!client) {
      setError('Supabase is not configured.');
      setRows([]);
      return;
    }
    setRows(null);
    void fetchAdminBookings(client, { stage, q, from, to }).then((result) => {
      if (!result.ok) {
        setError(result.error);
        setRows([]);
        return;
      }
      setError(null);
      setRows(result.rows);
      setTotal(result.total);
    });
  }, [stage, q, from, to, attempt]);

  const active = stage !== '' || q !== '' || from !== '' || to !== '';
  const stats = useMemo(() => {
    const list = rows ?? [];
    return {
      disputed: list.filter((r) => r.disputed).length,
      pending: list.filter((r) => (r.payouts_pending ?? 0) > 0).length,
      frozen: list.filter((r) => r.payouts_frozen).length,
    };
  }, [rows]);

  const payments = usePaymentLinks('booking', (rows ?? []).map((row) => row.id));

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operations"
        title="Bookings"
        description="Every booking with its stage, visit, payouts and any missed-visit decision. No names or phone numbers are shown here."
      />
      <StatGrid>
        <StatTile label="Bookings" value={total} hint={active ? 'Matching your filters' : 'All time'} loading={rows === null} />
        <StatTile label="Disputed" value={stats.disputed} tone={stats.disputed ? 'danger' : 'neutral'} hint="In this list" loading={rows === null} />
        <StatTile label="Payouts pending" value={stats.pending} tone={stats.pending ? 'warning' : 'neutral'} hint="In this list" loading={rows === null} />
        <StatTile label="Payouts frozen" value={stats.frozen} tone={stats.frozen ? 'danger' : 'neutral'} hint="In this list" loading={rows === null} />
      </StatGrid>
      <FilterBar
        summary={rows === null ? 'Loading…' : `${rows.length} shown of ${total}`}
        onClear={
          active
            ? () => {
                setStage('');
                setQ('');
                setFrom('');
                setTo('');
              }
            : null
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            label="Stage"
            value={stage}
            options={[{ value: '', label: 'All stages' }, ...BOOKING_STAGES.map((s) => ({ value: s, label: stageText(s) }))]}
            onChange={(event) => setStage(event.target.value)}
          />
          <SearchField value={q} onChange={setQ} placeholder="Booking ID or service" />
          <div className="grid grid-cols-2 gap-3 sm:col-span-2 lg:col-span-2">
            <Input label="From" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            <Input label="To" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
        </div>
      </FilterBar>
      {error ? (
        <ErrorState message={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : rows === null ? (
        <LoadingRows rows={5} label="Loading bookings" />
      ) : rows.length === 0 ? (
        <EmptyState title="No bookings match" description="Try a different stage, date or search." />
      ) : (
        <DataTable
          caption="Bookings"
          columns={[...COLUMNS, {
    key: 'payments',
    header: 'Payments',
    hideOnMobile: true,
    cell: (r) => (
      <span className="flex flex-col">
        {(payments?.[r.id] ?? []).map((p) => (
          <PaymentLink key={p.id} row={p} />
        ))}
        {payments && !payments[r.id] ? <span className="text-muted-foreground">—</span> : null}
      </span>
    ),
  } satisfies Column<AdminBookingRow>]}
          rows={rows}
          rowKey={(r) => r.id}
          rowHref={(r) => `/bookings/detail/?id=${encodeURIComponent(r.id)}`}
        />
      )}
    </div>
  );
}
