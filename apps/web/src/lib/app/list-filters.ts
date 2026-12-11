import type { AppRequest } from './types';
import type { VendorBooking } from '../vendor/types';

/** The choices kept in the address bar. An empty value means "no filter". */
export type ListFilters = {
  q: string;
  service: string;
  status: string;
  range: string;
};

export const EMPTY_FILTERS: ListFilters = { q: '', service: '', status: '', range: '' };

export const FILTER_KEYS = ['q', 'service', 'status', 'range'] as const;

export const RANGE_OPTIONS = [
  { value: '7d', label: 'Last 7 days', days: 7 },
  { value: '30d', label: 'Last 30 days', days: 30 },
  { value: '90d', label: 'Last 90 days', days: 90 },
] as const;

export function readFilters(params: { get(name: string): string | null }): ListFilters {
  return {
    q: (params.get('q') ?? '').slice(0, 80),
    service: params.get('service') ?? '',
    status: params.get('status') ?? '',
    range: params.get('range') ?? '',
  };
}

/** Builds the query string for the given filters, leaving out empty ones. */
export function filtersToQuery(filters: ListFilters): string {
  const out = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    const value = filters[key].trim();
    if (value) out.set(key, value);
  }
  return out.toString();
}

export function hasActiveFilters(filters: ListFilters): boolean {
  return FILTER_KEYS.some((key) => filters[key].trim() !== '');
}

export function inRange(iso: string | null | undefined, range: string, now: number): boolean {
  if (!range) return true;
  const option = RANGE_OPTIONS.find((o) => o.value === range);
  if (!option) return true;
  if (!iso) return false;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return false;
  return at >= now - option.days * 24 * 60 * 60 * 1000;
}

export function matchesSearch(q: string, fields: Array<string | null | undefined>): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => (f ?? '').toLowerCase().includes(needle));
}

export type Option = { value: string; label: string };

function distinctOptions(pairs: Array<[string | null | undefined, string | null | undefined]>): Option[] {
  const seen = new Map<string, string>();
  for (const [value, label] of pairs) {
    if (!value || seen.has(value)) continue;
    seen.set(value, label?.trim() || value.replace(/-/g, ' '));
  }
  return [...seen.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function requestServiceOptions(requests: AppRequest[]): Option[] {
  return distinctOptions(requests.map((r) => [r.categorySlug, r.categoryName]));
}

export function filterRequests(requests: AppRequest[], f: ListFilters, now: number): AppRequest[] {
  return requests.filter((r) => {
    if (f.service && r.categorySlug !== f.service) return false;
    if (f.status && r.status !== f.status) return false;
    if (!inRange(r.createdAt, f.range, now)) return false;
    const items = (r.payload?.items ?? []).map((i) => i.serviceName);
    return matchesSearch(f.q, [r.title, r.categoryName, ...items]);
  });
}

/** What a vendor sees in the status filter, in plain words. */
export const VENDOR_BOOKING_STATUS_OPTIONS: Option[] = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'paid', label: 'Paid' },
  { value: 'done', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

export function bookingServiceOptions(bookings: VendorBooking[]): Option[] {
  return distinctOptions(bookings.map((b) => [b.serviceSlug, b.serviceName]));
}

export function filterVendorBookings(
  bookings: VendorBooking[],
  f: ListFilters,
  now: number,
): VendorBooking[] {
  return bookings.filter((b) => {
    if (f.service && b.serviceSlug !== f.service) return false;
    if (f.status && b.status !== f.status) return false;
    if (!inRange(b.when, f.range, now)) return false;
    return matchesSearch(f.q, [b.title, b.serviceName, b.slotLabel]);
  });
}
