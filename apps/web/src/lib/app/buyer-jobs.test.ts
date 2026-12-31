import { describe, expect, it } from 'vitest';
import { remoteBuyerRequestSchema, remoteRequestToAppRequest } from './buyer-remote';
import { awaitingPayment } from './awaiting-payment';
import { bookingPill, bookingWhen, jobDate, jobPrice, jobsWith, pastJobPill, upcomingBookings, usedVendors } from './buyer-jobs';
import { needsYou, timeLeft } from './needs-you';
import { filterRequests, readFilters } from './list-filters';
import type { AppBooking, AppRequest } from './types';

const NOW = Date.parse('2026-12-31T09:00:00Z');
const req = (id: string, booking: Partial<AppBooking> | null, over: Partial<AppRequest> = {}): AppRequest => ({
  id, categorySlug: 'home-care', categoryName: 'Home care', title: `Job ${id}`, status: booking ? 'booked' : 'quotes_ready', involvement: 'match', answers: {},
  createdAt: `2026-12-${id.padStart(2, '0')}T10:00:00Z`, quotes: [], chatId: '',
  booking: booking ? { id: `b${id}`, status: 'awaiting_payment', totalMinor: 0, vendorName: 'Iconberg', vendorId: 'v1', ...booking } : null, ...over,
});
const quote = (vendorId: string, validUntil: string | null = null) => ({ id: `q${vendorId}`, vendorId, vendorAlias: 'Iconberg', validUntil }) as unknown as AppRequest['quotes'][number];

describe('what a booking says', () => {
  it('uses plain words, and a paid visit does not read as unpaid', () => {
    const label = (b: Partial<AppBooking>, over = {}) => bookingPill(req('1', b, over)).label;
    expect(label({ stage: 'inspection_fee' })).toBe('Pay to confirm');
    expect(label({ stage: null })).toBe('Pay to confirm');
    expect(label({ stage: 'visit' })).toBe('Visit booked');
    expect(label({ stage: 'job_price' })).toBe('Price to agree');
    expect(label({ status: 'paid', stage: 'service' })).toBe('In progress');
    expect(label({ status: 'completed', stage: 'done' })).toBe('Done');
    expect(label({ stage: 'service' }, { underReview: true })).toBe('Under review');
    expect(awaitingPayment(req('1', { stage: 'visit' }))).toBe(false);
    expect(awaitingPayment(req('1', { stage: 'inspection_fee' }))).toBe(true);
  });
  it('has no amount before there is a price', () => {
    expect(jobPrice(req('1', { totalMinor: 0 }))).toBeNull();
    expect(jobPrice(req('1', { totalMinor: 23_000_000 }))).toBe(23_000_000);
  });
  it('puts the soonest visit first and those without a date last', () => {
    const list = [req('9', { stage: 'job_price' }), req('8', { visitAt: '2027-01-05T10:00:00Z' }), req('3', { visitAt: '2027-01-01T15:00:00Z' }), req('2', { status: 'completed' }), req('1', { status: 'cancelled' })];
    expect(upcomingBookings(list).map((r) => r.id)).toEqual(['3', '8', '9']);
    expect(bookingWhen(list[2]!)).toBe('Fri 1 Jan, 16:00');
    expect(bookingWhen(list[0]!)).toBe('No date yet');
  });
});

describe('jobs with one vendor', () => {
  const list = [
    req('5', { vendorId: 'v2', vendorName: 'Other', status: 'paid', stage: 'service' }, { quotes: [quote('v1')] }),
    req('4', null, { quotes: [quote('v1')] }),
    req('3', { stage: 'visit', visitAt: '2027-01-01T12:00:00Z' }),
    req('2', { status: 'completed', stage: 'done', totalMinor: 23_000_000, completedAt: '2026-12-27T10:00:00Z' }),
    req('6', { status: 'cancelled' }),
    req('1', null, { quotes: [quote('v1')], ended: 'expired', status: 'completed' }),
  ];
  it('keeps the booked ones and open quotes, newest first, and leaves out a job another vendor got', () => {
    expect(jobsWith(list, 'v1').map((r) => [r.id, pastJobPill(r).label])).toEqual([['6', 'Cancelled'], ['4', 'Quote sent'], ['3', 'Upcoming'], ['2', 'Done']]);
    expect(jobsWith(list, 'nobody')).toEqual([]);
    expect(jobDate(list[2]!, NOW)).toBe('Visit Fri 1 Jan, 13:00');
    expect(jobDate(list[3]!, NOW)).toBe('27 Dec 2026');
  });
  it('is the same list on the requests page', () => {
    const filters = readFilters(new URLSearchParams('vendor=v1'));
    expect(filterRequests(list, filters, NOW).map((r) => r.id)).toEqual(['6', '4', '3', '2']);
  });
  it('counts a paid visit as a vendor used, the latest job first', () => {
    const used = usedVendors(list, NOW);
    expect(used.map((u) => [u.vendorId, u.jobs, u.when])).toEqual([['v1', 4, 'next 1 Jan'], ['v2', 1, 'last 5 Dec']]);
    expect(usedVendors([req('1', { stage: 'inspection_fee' }), req('2', { status: 'cancelled' })], NOW)).toEqual([]);
  });
});

describe('needs you', () => {
  it('gives one reason and one button: confirm first, then a near visit, then quotes', () => {
    const rows = needsYou([
      req('1', null, { quotes: [quote('v1', '2026-12-31T15:30:00Z')] }),
      req('2', { stage: 'visit', visitAt: '2027-01-01T15:00:00Z' }),
      req('3', { canConfirm: true, status: 'paid' }),
      req('4', { stage: 'visit', visitAt: '2027-01-09T15:00:00Z' }),
    ], NOW);
    expect(rows.map((r) => [r.title, r.reason, r.button])).toEqual([
      ['Job 3', 'Iconberg says the job is done', 'Confirm'], ['Job 2', 'Visit tomorrow, 16:00', 'Open'], ['Job 1', '1 quote waiting · expires in 6 h', 'Review'],
    ]);
    expect([timeLeft('2026-12-31T09:20:00Z', NOW), timeLeft('2027-01-05T09:00:00Z', NOW), timeLeft('2026-12-30T09:00:00Z', NOW)]).toEqual(['20 min', '5 days', null]);
  });
});

it('never shows a slug as a title or a category', () => {
  const row = (need_payload: Record<string, unknown>) => remoteRequestToAppRequest(remoteBuyerRequestSchema.parse({ id: 'r', category_slug: 'home-care', area_slug: 'lagos:lekki-phase-1', status: 'active', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', need_payload }));
  for (const need of [{}, { title: 'home care request' }, { items: [{ serviceSlug: 'ac-servicing', quantity: 3 }], typeSlug: 'apartment', summary: 'home-care · apartment · 3 units of AC servicing · 2026-12-20 · lagos:lekki-phase-1' }]) {
    const made = row(need);
    expect(`${made.title} ${made.categoryName}`).not.toMatch(/home-care|home care|lagos:|2026-/);
  }
  expect(row({ title: 'Apartment · AC servicing' }).title).toBe('Apartment · AC servicing');
});
