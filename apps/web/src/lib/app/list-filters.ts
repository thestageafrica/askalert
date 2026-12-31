import { appLimit } from './app-limits';
import { jobsWith } from './buyer-jobs';
import type { AppRequest } from './types';
import { vendorStep } from '../vendor/next-step';
import type { VendorBooking } from '../vendor/types';

/** A list's filters. An empty value means "no filter". The search text `q` stays out of the address. */
export type ListFilters = {
  q: string;
  service: string;
  status: string;
  range: string;
  /** The vendor bookings tab. */
  tab: string;
  /** Requests only: the jobs with one vendor, by the vendor's id. */
  vendor: string;
};

export const EMPTY_FILTERS: ListFilters = { q: '', service: '', status: '', range: '', tab: '', vendor: '' };

export const FILTER_KEYS = ['q', 'service', 'status', 'range', 'tab', 'vendor'] as const;

export const RANGE_OPTIONS = [
  { value: '7d', label: 'Last 7 days', days: 7 },
  { value: '30d', label: 'Last 30 days', days: 30 },
  { value: '90d', label: 'Last 90 days', days: 90 },
] as const;

export function readFilters(params: { get(name: string): string | null }): ListFilters {
  return {
    q: '',
    service: params.get('service') ?? '',
    status: params.get('status') ?? '',
    range: params.get('range') ?? '',
    tab: params.get('tab') ?? '',
    vendor: params.get('vendor') ?? '',
  };
}

/** Builds the query string for the given filters, leaving out empty ones. */
export function filtersToQuery(filters: ListFilters): string {
  const out = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    if (key === 'q') continue;
    const value = filters[key].trim();
    if (value) out.set(key, value);
  }
  return out.toString();
}

export function hasActiveFilters(filters: ListFilters): boolean {
  return FILTER_KEYS.some((key) => key !== 'tab' && key !== 'vendor' && filters[key].trim() !== '');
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

/** The part of the list a request belongs to. */
export type RequestGroup = 'waiting' | 'active' | 'booked' | 'ended';
export function requestGroup(r: Pick<AppRequest, 'status' | 'ended' | 'underReview'>): RequestGroup {
  // While AskAlert looks into a problem the job is not over.
  if (r.underReview) return 'booked';
  if (r.ended || r.status === 'completed') return 'ended';
  if (r.status === 'quotes_ready') return 'waiting';
  return r.status === 'booked' ? 'booked' : 'active';
}

export function filterRequests(requests: AppRequest[], f: ListFilters, now: number): AppRequest[] {
  return (f.vendor ? jobsWith(requests, f.vendor) : requests).filter((r) => {
    if (f.service && r.categorySlug !== f.service) return false;
    if (f.status && (r.ended ? 'ended' : r.status) !== f.status) return false;
    if (f.tab && requestGroup(r) !== f.tab) return false;
    if (!inRange(r.createdAt, f.range, now)) return false;
    const items = (r.payload?.items ?? []).map((i) => i.serviceName);
    return matchesSearch(f.q, [r.title, r.categoryName, ...items]);
  });
}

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
    if (f.tab && vendorBookingTab(b, now) !== f.tab) return false;
    return matchesSearch(f.q, [b.title, b.serviceName, b.slotLabel, b.area]);
  });
}

export const VENDOR_TABS = [
  { value: 'needs_action', label: 'Needs action' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'completed', label: 'Done' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'disputed', label: 'Disputed' },
] as const;

/** `older` has no tab of its own: it is the line under Needs action. */
export type VendorTab = (typeof VENDOR_TABS)[number]['value'] | 'older';

/** Set in Admin, Usage costs and limits. 90 days until it is read. */
const recentMs = () => (appLimit('vendor_older_days') ?? 90) * 24 * 60 * 60 * 1000;
/** An inspection visit that ended without the job, as the old inspection records say it. */
const STOPPED = ['CANCELLED', 'DECLINED', 'EXPIRED', 'VENDOR_NO_SHOW', 'BUYER_NO_SHOW'];

/** The later of the visit and the day it was booked. */
const lastDay = (b: VendorBooking) => Math.max(Date.parse(b.visitAt ?? '') || 0, Date.parse(b.when) || 0);

/** The one tab a booking belongs to. */
export function vendorBookingTab(b: VendorBooking, now: number): VendorTab {
  const stage = b.currentStage ?? '';
  if (stage === 'disputed') return 'disputed';
  if (b.status === 'cancelled' || ['cancelled', 'expired'].includes(stage) || STOPPED.includes(b.rawStatus ?? '')) return 'cancelled';
  if (b.status === 'done' || stage === 'done') return 'completed';
  if (vendorStep(b)?.yours) return now - lastDay(b) > recentMs() ? 'older' : 'needs_action';
  if (b.visitAt && Date.parse(b.visitAt) > now && (stage === 'visit' || stage === 'inspection_fee' || stage === 'vendor_chosen')) return 'upcoming';
  return 'in_progress';
}

export function vendorTabCounts(bookings: VendorBooking[], now: number): Record<VendorTab, number> {
  const out: Record<VendorTab, number> = { needs_action: 0, older: 0, upcoming: 0, in_progress: 0, completed: 0, cancelled: 0, disputed: 0 };
  for (const b of bookings) out[vendorBookingTab(b, now)] += 1;
  return out;
}

/** The old inspection row is hidden when the same request already has a booking row. */
export function dedupeVendorBookings(bookings: VendorBooking[]): VendorBooking[] {
  const withBooking = new Set(bookings.filter((b) => b.kind !== 'inspection').map((b) => b.leadId));
  return bookings.filter((b) => b.kind !== 'inspection' || !withBooking.has(b.leadId));
}

export function vendorEarnings(bookings: VendorBooking[]): { owedMinor: number; paidOutMinor: number } {
  return bookings.reduce(
    (sum, b) => ({ owedMinor: sum.owedMinor + (b.owedMinor ?? 0), paidOutMinor: sum.paidOutMinor + (b.paidOutMinor ?? 0) }),
    { owedMinor: 0, paidOutMinor: 0 },
  );
}
