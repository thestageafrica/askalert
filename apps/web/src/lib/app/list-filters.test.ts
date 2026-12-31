import { describe, expect, it } from 'vitest';
import type { AppRequest } from './types';
import type { VendorBooking } from '../vendor/types';
import {
  EMPTY_FILTERS,
  bookingServiceOptions,
  filterRequests,
  filterVendorBookings,
  filtersToQuery,
  hasActiveFilters,
  inRange,
  readFilters,
  requestServiceOptions,
} from './list-filters';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function req(over: Partial<AppRequest>): AppRequest {
  return {
    id: 'r', categorySlug: 'ac-repair', categoryName: 'AC repair', title: 'Fix my AC', status: 'searching',
    involvement: 'autopilot', answers: {}, createdAt: new Date(NOW - DAY).toISOString(), quotes: [], chatId: 'c',
    ...over,
  } as AppRequest;
}

function booking(over: Partial<VendorBooking>): VendorBooking {
  return {
    id: 'b', leadId: 'l', title: 'AC servicing', amountMinor: 100000, when: new Date(NOW - DAY).toISOString(),
    status: 'upcoming', serviceSlug: 'ac-repair', serviceName: 'AC repair', ...over,
  };
}

describe('filters in the address bar', () => {
  it('reads and writes the same choices, leaving out empty ones', () => {
    const f = readFilters(new URLSearchParams('service=ac-repair&status=booked&q=lekki'));
    expect(f).toEqual({ q: '', service: 'ac-repair', status: 'booked', range: '', tab: '', vendor: '' });
    // Search text is never read from or written to the address.
    expect(f.q).toBe('');
    expect(filtersToQuery({ ...f, q: 'Ada Obi' })).toBe('service=ac-repair&status=booked');
    expect(filtersToQuery(EMPTY_FILTERS)).toBe('');
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters(f)).toBe(true);
  });
  it('ignores a date range it does not know', () => {
    expect(inRange('2020-01-01T00:00:00Z', 'nonsense', NOW)).toBe(true);
    expect(inRange('2026-12-10T00:00:00Z', '7d', NOW)).toBe(true);
    expect(inRange('2026-11-01T00:00:00Z', '7d', NOW)).toBe(false);
  });
});

describe('buyer requests', () => {
  const list = [
    req({ id: '1' }),
    req({ id: '2', categorySlug: 'shortlets', categoryName: 'Shortlets', title: 'Lekki weekend', status: 'booked' }),
    req({ id: '3', createdAt: new Date(NOW - 40 * DAY).toISOString() }),
  ];
  it('filters by service, status, date and text', () => {
    const ids = (f: Partial<typeof EMPTY_FILTERS>) => filterRequests(list, { ...EMPTY_FILTERS, ...f }, NOW).map((r) => r.id);
    expect(ids({})).toEqual(['1', '2', '3']);
    expect(ids({ service: 'shortlets' })).toEqual(['2']);
    expect(ids({ status: 'booked' })).toEqual(['2']);
    expect(ids({ range: '30d' })).toEqual(['1', '2']);
    expect(ids({ q: 'LEKKI' })).toEqual(['2']);
    expect(ids({ service: 'shortlets', status: 'searching' })).toEqual([]);
  });
  it('offers each service once, with its name', () => {
    expect(requestServiceOptions(list)).toEqual([
      { value: 'ac-repair', label: 'AC repair' },
      { value: 'shortlets', label: 'Shortlets' },
    ]);
  });
});

describe('vendor bookings', () => {
  const list = [
    booking({ id: '1' }),
    booking({ id: '2', serviceSlug: 'cleaning', serviceName: 'Cleaning', title: 'Deep clean', status: 'done' }),
    booking({ id: '3', serviceSlug: null, serviceName: null, status: 'paid' }),
  ];
  it('filters by service, status and text', () => {
    const ids = (f: Partial<typeof EMPTY_FILTERS>) => filterVendorBookings(list, { ...EMPTY_FILTERS, ...f }, NOW).map((b) => b.id);
    expect(ids({ service: 'cleaning' })).toEqual(['2']);
    expect(ids({ status: 'paid' })).toEqual(['3']);
    expect(ids({ q: 'deep' })).toEqual(['2']);
    expect(ids({ service: 'plumbing' })).toEqual([]);
  });
  it('skips bookings with no service when listing options', () => {
    expect(bookingServiceOptions(list).map((o) => o.value)).toEqual(['ac-repair', 'cleaning']);
  });
});

describe('vendor tabs and earnings', () => {
  it('hides the old inspection row when a booking row exists for the same request', async () => {
    const { dedupeVendorBookings } = await import('./list-filters');
    const rows = [
      booking({ id: 'a', leadId: 'r1', kind: 'booking' }),
      booking({ id: 'b', leadId: 'r1', kind: 'inspection' }),
      booking({ id: 'c', leadId: 'r2', kind: 'inspection' }),
    ];
    expect(dedupeVendorBookings(rows).map((b) => b.id)).toEqual(['a', 'c']);
  });
  const later = new Date(NOW + 2 * DAY).toISOString();
  it('puts each booking on exactly one tab', async () => {
    const { vendorBookingTab, vendorTabCounts, vendorEarnings } = await import('./list-filters');
    expect(vendorBookingTab(booking({ currentStage: 'visit', nextActionKey: 'set_visit_time' }), NOW)).toBe('needs_action');
    expect(vendorBookingTab(booking({ currentStage: 'visit', nextActionKey: 'waiting_for_visit', visitAt: later }), NOW)).toBe('upcoming');
    expect(vendorBookingTab(booking({ currentStage: 'service', nextActionKey: 'waiting_for_buyer' }), NOW)).toBe('in_progress');
    expect(vendorBookingTab(booking({ currentStage: 'done' }), NOW)).toBe('completed');
    expect(vendorBookingTab(booking({ currentStage: 'disputed', nextActionKey: 'set_visit_time' }), NOW)).toBe('disputed');
    expect(vendorBookingTab(booking({ currentStage: 'cancelled' }), NOW)).toBe('cancelled');
    expect(vendorBookingTab(booking({ currentStage: 'expired' }), NOW)).toBe('cancelled');
    const all = [booking({ id: '1', nextActionKey: 'vendor_arrive' }), booking({ id: '2', currentStage: 'done' })];
    const counts = vendorTabCounts(all, NOW);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(2);
    expect(vendorEarnings([booking({ owedMinor: 500, paidOutMinor: 100 }), booking({ owedMinor: 250 })])).toEqual({ owedMinor: 750, paidOutMinor: 100 });
  });
  it('the tab filter narrows the list and is not counted as an active filter', async () => {
    const { hasActiveFilters } = await import('./list-filters');
    const list = [booking({ id: '1', nextActionKey: 'vendor_arrive' }), booking({ id: '2', currentStage: 'done' })];
    expect(filterVendorBookings(list, { ...EMPTY_FILTERS, tab: 'completed' }, NOW).map((b) => b.id)).toEqual(['2']);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, tab: 'completed' })).toBe(false);
  });
});
