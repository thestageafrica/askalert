'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { Button, Select, useKeptText } from '@askalert/ui';

/** Date windows an admin list can be narrowed to. */
export const ADMIN_RANGES = [
  { value: '', label: 'Any time' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export function withinRange(iso: string, range: string, now = Date.now()): boolean {
  const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : 0;
  if (!days) return true;
  const at = Date.parse(iso);
  return !Number.isNaN(at) && at >= now - days * DAY_MS;
}

export function textMatches(q: string, fields: Array<string | null | undefined>): boolean {
  const needle = q.trim().toLowerCase();
  return !needle || fields.some((f) => (f ?? '').toLowerCase().includes(needle));
}

/** Reads and writes one filter in the address bar. The page must sit inside a Suspense boundary. */
export function useUrlFilter(key: string): [string, (value: string) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = params.get(key) ?? '';
  const set = useCallback(
    (next: string) => {
      const out = new URLSearchParams(params.toString());
      if (next) out.set(key, next);
      else out.delete(key);
      const qs = out.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [key, params, pathname, router],
  );
  return [value, set];
}

/** A list's search text: kept in memory, never in the address, because staff search by name. */
export function useSearchText(): [string, (value: string) => void] {
  return useKeptText(`admin-search:${usePathname()}`);
}

type ToolbarProps = {
  q: string;
  onQ: (value: string) => void;
  range: string;
  onRange: (value: string) => void;
  searchHint: string;
  shown: number;
  total: number;
};

/** Search box, date window and a "Clear filters" action for a list. */
export function ListToolbar({ q, onQ, range, onRange, searchHint, shown, total }: ToolbarProps) {
  const active = q !== '' || range !== '';
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Search
          <input
            type="search"
            value={q}
            maxLength={60}
            placeholder={searchHint}
            onChange={(event) => onQ(event.target.value)}
            className="min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-base text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-navy-900 dark:text-surface"
          />
        </label>
        <Select
          label="Date"
          value={range}
          options={ADMIN_RANGES.map((r) => ({ value: r.value, label: r.label }))}
          onChange={(event) => onRange(event.target.value)}
        />
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {active ? `Showing ${shown} of ${total}` : `${total} in total`}
        </p>
        {active ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => {
              onQ('');
              onRange('');
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}
