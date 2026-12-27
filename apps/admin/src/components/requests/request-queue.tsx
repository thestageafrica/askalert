'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import {
  DEFAULT_REQUEST_FILTERS,
  REQUEST_SOURCES,
  REQUEST_STATUSES,
  inspectionStateLabel,
  listRequests,
  maskedBuyer,
  requestSourceLabel,
  requestStatusLabel,
  type RequestFilters,
  type AdminRequestRow,
} from '@askalert/db';
import { formatWhen, labelForSlug, requestAdminClient, waitingText } from '../../lib/request-admin';
import { toneForStatus } from '../../lib/status-tone';
import {
  DataTable,
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingRows,
  PageHeader,
  Pagination,
  StatGrid,
  StatTile,
  StatusBadge,
  type Column,
} from '../admin-ui';
import { PaymentLink, usePaymentLinks } from '../payments/payment-links';

const ALL = 'all';

const SORTS: ReadonlyArray<{ value: RequestFilters['sort']; label: string }> = [
  { value: 'created', label: 'Newest first' },
  { value: 'activity', label: 'Latest activity' },
  { value: 'quotes', label: 'Most quotes' },
  { value: 'status', label: 'Status' },
  { value: 'reference', label: 'Reference' },
];

const orNull = (value: string): string | null => (value === ALL || value === '' ? null : value);

/** The live queue. Real requests from the app and from WhatsApp. No demo data. */
export function RequestQueue() {
  const [filters, setFilters] = useState<RequestFilters>(DEFAULT_REQUEST_FILTERS);
  const [searchText, setSearchText] = useState('');
  const [rows, setRows] = useState<AdminRequestRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);
  const [knownCategories, setKnownCategories] = useState<string[]>([]);
  const [knownAreas, setKnownAreas] = useState<string[]>([]);

  const payments = usePaymentLinks('request', (rows ?? []).map((row) => row.id));

  const load = useCallback(async () => {
    const client = requestAdminClient();
    if (!client) {
      setConfigured(false);
      return;
    }
    setRows(null);
    setError(null);
    const result = await listRequests(client, filters);
    if (!result.ok) {
      setError(result.error);
      setRows([]);
      setTotal(0);
      return;
    }
    setRows(result.value.rows);
    setTotal(result.value.total);
    setKnownCategories((current) =>
      Array.from(new Set([...current, ...result.value.rows.map((row) => row.category_slug)])).sort(),
    );
    setKnownAreas((current) =>
      Array.from(new Set([...current, ...result.value.rows.map((row) => row.area_slug)])).sort(),
    );
  }, [filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const change = (patch: Partial<RequestFilters>) => {
    setFilters((current) => ({ ...current, ...patch, page: 0 }));
  };

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    change({ search: searchText });
  };

  const lastPage = Math.max(0, Math.ceil(total / filters.pageSize) - 1);
  const list = rows ?? [];
  const stuck = list.filter((r) => r.is_stuck).length;
  const needsAdmin = list.filter((r) => r.lifecycle === 'NEEDS_ADMIN').length;
  const noQuotes = list.filter((r) => r.quotes === 0).length;
  const hasFilters = JSON.stringify(filters) !== JSON.stringify(DEFAULT_REQUEST_FILTERS);
  const resetAll = () => {
    setSearchText('');
    setFilters(DEFAULT_REQUEST_FILTERS);
  };

  const columns: ReadonlyArray<Column<AdminRequestRow>> = [
    {
      key: 'ref',
      header: 'Request',
      primary: true,
      cell: (row) => (
        <span className="flex flex-col">
          <span>{row.reference}</span>
          <span className="text-xs font-normal text-muted-foreground">
            {labelForSlug(row.category_slug)}
            {row.type_slug ? ` · ${labelForSlug(row.type_slug)}` : ''}
          </span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge tone={toneForStatus(row.status)}>{requestStatusLabel(row.status)}</StatusBadge>
          {row.is_stuck ? <StatusBadge tone="danger">Stuck · {waitingText(row.waiting_hours)}</StatusBadge> : null}
          {row.lifecycle === 'NEEDS_ADMIN' ? <StatusBadge tone="warning">Needs admin</StatusBadge> : null}
          {row.duplicate_of ? <StatusBadge tone="warning">Possible duplicate of {row.duplicate_of}</StatusBadge> : null}
        </span>
      ),
    },
    { key: 'area', header: 'Area', cell: (row) => labelForSlug(row.area_slug) },
    {
      key: 'services',
      header: 'Services',
      hideOnMobile: true,
      cell: (row) => (row.service_slugs.length > 0 ? <span className="text-xs">{row.service_slugs.map(labelForSlug).join(', ')}</span> : <span className="text-muted-foreground">—</span>),
    },
    { key: 'quotes', header: 'Quotes', align: 'right', cell: (row) => row.quotes },
    { key: 'visit', header: 'Site visit', cell: (row) => <span className="text-xs">{inspectionStateLabel(row.inspection_state)}</span> },
    { key: 'source', header: 'Source', cell: (row) => <span className="text-xs">{requestSourceLabel(row.source)} · Buyer {maskedBuyer(row.buyer_last4)}</span> },
    {
      key: 'activity',
      header: 'Last activity',
      cell: (row) => <span className="text-xs text-muted-foreground">{formatWhen(row.last_activity_at)}</span>,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operations"
        title="Requests"
        description="Every ask from the app and from WhatsApp. Buyers show as the last four digits only."
      />
      <StatGrid>
        <StatTile label="Requests" value={total} hint={hasFilters ? 'Matching your filters' : 'All time'} loading={rows === null} />
        <StatTile label="Stuck" value={stuck} tone={stuck ? 'danger' : 'neutral'} hint="On this page" loading={rows === null} />
        <StatTile label="Needs admin" value={needsAdmin} tone={needsAdmin ? 'warning' : 'neutral'} hint="On this page" loading={rows === null} />
        <StatTile label="No quotes yet" value={noQuotes} tone={noQuotes ? 'accent' : 'neutral'} hint="On this page" loading={rows === null} />
      </StatGrid>

      <FilterBar
        summary={rows === null ? 'Loading…' : total === 1 ? '1 request' : `${total} requests`}
        onClear={hasFilters || searchText ? resetAll : null}
      >
        <form onSubmit={submitSearch} className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Input
              label="Search"
              hint="A reference, or the last 4 digits of the buyer's number."
              value={searchText}
              maxLength={40}
              onChange={(event) => setSearchText(event.target.value)}
            />
          </div>
          <Button type="submit">Search</Button>
          {filters.search ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setSearchText('');
                change({ search: '' });
              }}
            >
              Clear search
            </Button>
          ) : null}
        </form>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            label="Status"
            value={filters.status ?? ALL}
            options={[{ value: ALL, label: 'All statuses' }, ...REQUEST_STATUSES.map((item) => ({ value: item.value, label: item.label }))]}
            onChange={(event) => change({ status: orNull(event.target.value) })}
          />
          <Select
            label="Category"
            value={filters.category ?? ALL}
            options={[{ value: ALL, label: 'All categories' }, ...knownCategories.map((slug) => ({ value: slug, label: labelForSlug(slug) }))]}
            onChange={(event) => change({ category: orNull(event.target.value) })}
          />
          <Select
            label="Source"
            value={filters.source ?? ALL}
            options={[{ value: ALL, label: 'App and WhatsApp' }, ...REQUEST_SOURCES.map((item) => ({ value: item.value, label: item.label }))]}
            onChange={(event) => change({ source: orNull(event.target.value) })}
          />
          <Select
            label="Area"
            value={filters.area ?? ALL}
            options={[{ value: ALL, label: 'All areas' }, ...knownAreas.map((slug) => ({ value: slug, label: labelForSlug(slug) }))]}
            onChange={(event) => change({ area: orNull(event.target.value) })}
          />
        </div>

        <details className="rounded-xl border border-border/60 bg-card-muted/30 px-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">More filters and sorting</summary>
          <div className="space-y-3 pb-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Input label="From" type="date" value={filters.from ?? ''} onChange={(event) => change({ from: event.target.value || null })} />
              <Input label="To" type="date" value={filters.to ?? ''} onChange={(event) => change({ to: event.target.value || null })} />
              <Select
                label="Quotes"
                value={filters.hasQuotes === null ? ALL : filters.hasQuotes ? 'yes' : 'no'}
                options={[
                  { value: ALL, label: 'With or without quotes' },
                  { value: 'yes', label: 'Has quotes' },
                  { value: 'no', label: 'No quotes yet' },
                ]}
                onChange={(event) => change({ hasQuotes: event.target.value === ALL ? null : event.target.value === 'yes' })}
              />
              <Select
                label="Sort by"
                value={filters.sort}
                options={SORTS.map((item) => ({ value: item.value, label: item.label }))}
                onChange={(event) => change({ sort: event.target.value as RequestFilters['sort'] })}
              />
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  className="size-5 accent-orange-500"
                  checked={filters.stuckOnly}
                  onChange={(event) => change({ stuckOnly: event.target.checked })}
                />
                Only stuck requests
              </label>
              <div className="w-44">
                <Input
                  label="Stuck after (hours)"
                  type="number"
                  min={1}
                  max={720}
                  value={filters.stuckHours}
                  onChange={(event) => {
                    const hours = Number.parseInt(event.target.value, 10);
                    change({ stuckHours: Number.isFinite(hours) ? Math.min(720, Math.max(1, hours)) : 24 });
                  }}
                />
              </div>
              <p className="pb-3 text-xs text-muted-foreground">Stuck means no vendor has answered for that many hours.</p>
            </div>
          </div>
        </details>
      </FilterBar>

      {!configured ? (
        <EmptyState title="Not connected" description="This build is not connected to Supabase, so there is no real queue to show." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : rows === null ? (
        <LoadingRows rows={5} label="Loading requests" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No requests match these filters"
          description="Try widening the filters."
          action={
            hasFilters ? (
              <Button type="button" variant="secondary" onClick={resetAll}>
                Reset filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <DataTable
            caption="Requests"
            columns={[...columns, {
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
  } satisfies Column<AdminRequestRow>]}
            rows={rows}
            rowKey={(row) => row.id}
            rowHref={(row) => `/requests/detail/?id=${encodeURIComponent(row.id)}`}
          />
          <Pagination
            page={filters.page}
            lastPage={lastPage}
            onPrev={() => setFilters((current) => ({ ...current, page: Math.max(0, current.page - 1) }))}
            onNext={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}
          />
        </>
      )}
    </div>
  );
}
