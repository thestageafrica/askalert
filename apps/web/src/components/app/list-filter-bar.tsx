'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { Button, cn, useKeptText } from '@askalert/ui';
import {
  RANGE_OPTIONS,
  filtersToQuery,
  hasActiveFilters,
  readFilters,
  type ListFilters,
  type Option,
} from '../../lib/app/list-filters';

/**
 * Keeps the list filters in the address bar (?service=…&status=…), so they survive a reload and can be
 * shared. The search text is kept in memory only, because it can hold names. The page that uses this must
 * sit inside a Suspense boundary.
 */
export function useListFilters(): { filters: ListFilters; setFilter: (key: keyof ListFilters, value: string) => void; /** Keeps the open tab unless told otherwise. */ clear: (tabToo?: unknown) => void } {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useKeptText(`list-search:${pathname}`);
  const filters = useMemo(() => ({ ...readFilters(params), q }), [params, q]);

  const go = useCallback(
    (next: ListFilters) => {
      const qs = filtersToQuery(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  return {
    filters,
    setFilter: (key, value) => (key === 'q' ? setQ(value) : go({ ...filters, [key]: value })),
    clear: (tabToo) => {
      setQ('');
      go({ q: '', service: '', status: '', range: '', tab: tabToo === true ? '' : filters.tab, vendor: tabToo === true ? '' : filters.vendor });
    },
  };
}

const fieldClass =
  'min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm text-navy-900 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ' +
  'focus-visible:ring-offset-background dark:bg-navy-900 dark:text-surface';

type Props = {
  filters: ListFilters;
  onChange: (key: keyof ListFilters, value: string) => void;
  onClear: () => void;
  serviceOptions: Option[];
  statusOptions: Option[];
  searchLabel: string;
  resultCount: number;
  totalCount: number;
  className?: string;
};

export function ListFilterBar({
  filters,
  onChange,
  onClear,
  serviceOptions,
  statusOptions,
  searchLabel,
  resultCount,
  totalCount,
  className,
}: Props) {
  const active = hasActiveFilters(filters);
  return (
    <section aria-label="Filters" className={cn('space-y-2', className)}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground sm:col-span-2 lg:col-span-1">
          Search
          <input
            type="search"
            value={filters.q}
            onChange={(event) => onChange('q', event.target.value)}
            placeholder={searchLabel}
            maxLength={80}
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          Service
          <select value={filters.service} onChange={(event) => onChange('service', event.target.value)} className={fieldClass}>
            <option value="">All services</option>
            {serviceOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {statusOptions.length > 0 ? (
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          Status
          <select value={filters.status} onChange={(event) => onChange('status', event.target.value)} className={fieldClass}>
            <option value="">All statuses</option>
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        ) : null}
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          Date
          <select value={filters.range} onChange={(event) => onChange('range', event.target.value)} className={fieldClass}>
            <option value="">Any time</option>
            {RANGE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {active ? `Showing ${resultCount} of ${totalCount}` : `${totalCount} in total`}
        </p>
        {active ? (
          <Button type="button" variant="ghost" onClick={onClear} className="min-h-11">
            Clear filters
          </Button>
        ) : null}
      </div>
    </section>
  );
}
