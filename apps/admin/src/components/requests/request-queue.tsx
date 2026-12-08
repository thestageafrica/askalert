'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Select, cn } from '@askalert/ui';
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
import {
  formatWhen,
  labelForSlug,
  requestAdminClient,
  requestStatusClass,
  waitingText,
} from '../../lib/request-admin';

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

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Requests</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Every ask from the app and from WhatsApp. Buyers show as the last four digits only.
        </p>
      </div>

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
          options={[
            { value: ALL, label: 'All statuses' },
            ...REQUEST_STATUSES.map((item) => ({ value: item.value, label: item.label })),
          ]}
          onChange={(event) => change({ status: orNull(event.target.value) })}
        />
        <Select
          label="Category"
          value={filters.category ?? ALL}
          options={[
            { value: ALL, label: 'All categories' },
            ...knownCategories.map((slug) => ({ value: slug, label: labelForSlug(slug) })),
          ]}
          onChange={(event) => change({ category: orNull(event.target.value) })}
        />
        <Select
          label="Source"
          value={filters.source ?? ALL}
          options={[
            { value: ALL, label: 'App and WhatsApp' },
            ...REQUEST_SOURCES.map((item) => ({ value: item.value, label: item.label })),
          ]}
          onChange={(event) => change({ source: orNull(event.target.value) })}
        />
        <Select
          label="Area"
          value={filters.area ?? ALL}
          options={[
            { value: ALL, label: 'All areas' },
            ...knownAreas.map((slug) => ({ value: slug, label: labelForSlug(slug) })),
          ]}
          onChange={(event) => change({ area: orNull(event.target.value) })}
        />
        <Input
          label="From"
          type="date"
          value={filters.from ?? ''}
          onChange={(event) => change({ from: event.target.value || null })}
        />
        <Input
          label="To"
          type="date"
          value={filters.to ?? ''}
          onChange={(event) => change({ to: event.target.value || null })}
        />
        <Select
          label="Quotes"
          value={filters.hasQuotes === null ? ALL : filters.hasQuotes ? 'yes' : 'no'}
          options={[
            { value: ALL, label: 'With or without quotes' },
            { value: 'yes', label: 'Has quotes' },
            { value: 'no', label: 'No quotes yet' },
          ]}
          onChange={(event) =>
            change({ hasQuotes: event.target.value === ALL ? null : event.target.value === 'yes' })
          }
        />
        <Select
          label="Sort by"
          value={filters.sort}
          options={SORTS.map((item) => ({ value: item.value, label: item.label }))}
          onChange={(event) => change({ sort: event.target.value as RequestFilters['sort'] })}
        />
      </div>

      <div className="flex flex-wrap items-end gap-4 rounded-2xl border border-border bg-card p-4">
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            className="h-5 w-5"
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
        <p className="text-sm text-muted-foreground">
          Stuck means no vendor has answered for that many hours.
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setSearchText('');
            setFilters(DEFAULT_REQUEST_FILTERS);
          }}
        >
          Reset filters
        </Button>
      </div>

      {!configured ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          This build is not connected to Supabase, so there is no real queue to show.
        </p>
      ) : error ? (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-card p-4 text-sm text-danger">
          {error}
        </p>
      ) : rows === null ? (
        <div className="h-32 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          No requests match these filters.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {total === 1 ? '1 request' : `${total} requests`}
          </p>
          <ul className="space-y-3">
            {rows.map((row) => (
              <li key={row.id}>
                <Link
                  href={`/requests/detail/?id=${encodeURIComponent(row.id)}`}
                  className="block min-h-11 rounded-[1.35rem] border border-border/70 bg-card p-4 shadow-sm transition hover:border-orange-500/40"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-base font-extrabold text-foreground">{row.reference}</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {labelForSlug(row.category_slug)}
                        {row.type_slug ? ` · ${labelForSlug(row.type_slug)}` : ''} ·{' '}
                        {labelForSlug(row.area_slug)}
                      </p>
                      {row.service_slugs.length > 0 ? (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {row.service_slugs.map(labelForSlug).join(', ')}
                        </p>
                      ) : null}
                      <p className="mt-1 text-xs text-muted-foreground">
                        {requestSourceLabel(row.source)} · Buyer {maskedBuyer(row.buyer_last4)} · Sent{' '}
                        {formatWhen(row.created_at)}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Last activity {formatWhen(row.last_activity_at)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-1 text-xs font-bold',
                          requestStatusClass(row.status),
                        )}
                      >
                        {requestStatusLabel(row.status)}
                      </span>
                      {row.is_stuck ? (
                        <span className="rounded-full bg-danger/15 px-2.5 py-1 text-xs font-bold text-danger">
                          Stuck · {waitingText(row.waiting_hours)}
                        </span>
                      ) : null}
                      {row.lifecycle === 'NEEDS_ADMIN' ? (
                        <span className="rounded-full bg-warning/25 px-2.5 py-1 text-xs font-bold text-orange-800 dark:text-orange-300">
                          Waiting too long · needs admin
                        </span>
                      ) : null}
                      <span className="text-xs font-semibold text-muted-foreground">
                        {row.quotes === 1 ? '1 quote' : `${row.quotes} quotes`}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {inspectionStateLabel(row.inspection_state)}
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="secondary"
              disabled={filters.page === 0}
              onClick={() => setFilters((current) => ({ ...current, page: Math.max(0, current.page - 1) }))}
            >
              Previous
            </Button>
            <span className="text-sm text-muted-foreground">
              Page {filters.page + 1} of {lastPage + 1}
            </span>
            <Button
              type="button"
              variant="secondary"
              disabled={filters.page >= lastPage}
              onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}
            >
              Next
            </Button>
          </div>
        </>
      )}

      <Button href="/" variant="secondary">
        Back to dashboard
      </Button>
    </div>
  );
}
