import { describe, expect, it } from 'vitest';
import { filterVendorBookings, readFilters, vendorTabCounts } from '../app/list-filters';
import { vendorStep } from './next-step';
import type { VendorBooking, VendorLead, VendorQuote } from './types';
import { resolveLead } from './vendor-desk';
import { doNext, leadsToAnswer, mergeLead, upcomingJobs } from './vendor-work';

const NOW = Date.parse('2026-12-31T09:00:00Z');
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();
const lead = (id: string, over: Partial<VendorLead> = {}): VendorLead => ({ id, requestId: `r-${id}`, categorySlug: 'home-care', categoryName: 'Home care', title: `Lead ${id}`, area: null, summary: '', status: 'new', createdAt: at(-5), expiresAt: at(30), ...over });
const booking = (id: string, over: Partial<VendorBooking> = {}): VendorBooking => ({ id, leadId: `r-${id}`, title: `Job ${id}`, amountMinor: 0, when: at(-48), status: 'upcoming', kind: 'booking', currentStage: 'visit', nextActionKey: 'vendor_arrive', visitAt: at(30), ...over });

/** Every step get_booking_plan can name for a vendor. */
const KEYS = 'respond_skip_request waiting_for_skip_response send_fixed_price waiting_for_fixed_price_response waiting_for_inspection_fee respond_visit_change waiting_for_visit_change set_visit_time vendor_arrive vendor_confirm_visit mark_viewing_done waiting_for_viewing_result respond_to_job_counter waiting_for_buyer_job_price_response send_job_price revise_job_quote price_overdue_vendor waiting_for_balance_payment waiting_for_payment waiting_for_buyer_confirmation vendor_in_service extra_work_pending respond_change_request mark_job_done payout_status booking_cancelled booking_expired confirm_or_dispute'.split(' ');

describe('the next step', () => {
  it('has words for every step, and never shows a stored name', () => {
    for (const key of [...KEYS, 'some_new_step']) expect(vendorStep({ nextActionKey: key })?.label).toMatch(/^[A-Z][a-z ]+$/);
    expect(KEYS.filter((key) => vendorStep({ nextActionKey: key })?.label === 'Open')).toEqual([]);
    expect([vendorStep({ nextActionKey: 'vendor_arrive' })?.label, vendorStep({ nextActionKey: 'waiting_for_payment' })?.yours, vendorStep({ nextActionKey: 'some_new_step' })?.label]).toEqual(['Check in', false, 'Open']);
    expect(vendorStep({ nextActionKey: 'vendor_arrive', visitChangeBy: 'buyer' })?.label).toBe('Answer the new time');
    expect(vendorStep({})).toBeNull();
  });
});

describe('the counters', () => {
  it('counts only leads that can still be answered', () => {
    const raw = [lead('a'), lead('b', { expiresAt: at(-1) }), lead('c', { status: 'quoted' }), lead('d', { status: 'questioned' }), lead('e', { status: 'declined' })];
    expect(leadsToAnswer(raw.map((l) => resolveLead(l, [], NOW))).map((l) => l.id)).toEqual(['a']);
  });
  it('counts a job once, and leaves out what is over, in dispute or did not happen', () => {
    const list = [
      booking('later', { visitAt: at(50) }), booking('soon', { visitAt: at(3) }), booking('none', { visitAt: null, nextActionKey: 'set_visit_time' }),
      booking('copy', { leadId: 'r-soon', kind: 'inspection' }), booking('dispute', { currentStage: 'disputed' }), booking('done', { status: 'done', currentStage: 'done' }),
      ...['EXPIRED', 'VENDOR_NO_SHOW', 'BUYER_NO_SHOW'].map((rawStatus) => booking(rawStatus, { kind: 'inspection', rawStatus, currentStage: null, nextActionKey: null })),
      booking('old', { when: at(-24 * 200), visitAt: null, nextActionKey: 'send_job_price' }),
    ];
    expect(upcomingJobs(list, NOW).map((b) => b.id)).toEqual(['soon', 'later', 'none']);
  });
});

describe('needs action', () => {
  it('holds only bookings from the last 90 days, and keeps the older ones apart', () => {
    const list = [booking('new'), booking('d89', { when: at(-24 * 89), visitAt: null }), booking('d91', { when: at(-24 * 91), visitAt: null }), booking('waits', { nextActionKey: 'waiting_for_payment', visitAt: null }), booking('gone', { currentStage: 'expired' }), booking('row', { currentStage: 'disputed' })];
    expect(vendorTabCounts(list, NOW)).toEqual({ needs_action: 2, older: 1, upcoming: 0, in_progress: 1, completed: 0, cancelled: 1, disputed: 1 });
    const tab = (name: string) => filterVendorBookings(list, readFilters(new URLSearchParams(`tab=${name}`)), NOW).map((b) => b.id);
    expect(tab('older')).toEqual(['d91']);
    expect(tab('needs_action')).toEqual(['new', 'd89']);
  });
});

describe('do next', () => {
  it('puts a near visit or a job to confirm first, then a lead that ends today, then messages, three at most', () => {
    const jobs = [booking('visit', { visitAt: at(30) }), booking('far', { visitAt: at(200) }), booking('time', { nextActionKey: 'set_visit_time', visitAt: null })];
    const rows = doNext([lead('ends', { expiresAt: at(5) }), lead('later', { expiresAt: at(60) })], jobs, 1, NOW);
    expect(rows.map((r) => [r.title, r.reason, r.href])).toEqual([
      ['Job visit', 'Visit tomorrow, 16:00 · Check in', '/vendor/bookings/detail/?id=r-visit'],
      ['Lead ends', 'Lead ends in 5 h', '/vendor/leads/?lead=ends'],
      ['1 unread message', 'Open your chats', '/vendor/chat/'],
    ]);
    expect(doNext([], [], 0, NOW)).toEqual([]);
    expect(doNext([], ['1', '2', '3', '4'].map((id) => booking(id, { nextActionKey: 'mark_job_done' })), 2, NOW)).toHaveLength(3);
  });
});

describe('the refresh', () => {
  const quote = { id: 'q', status: 'sent', kind: 'custom', amountMinor: 100, breakdown: {}, message: '', revision: 1, validUntil: null, createdByChannel: 'app', createdAt: at(-1), revisions: [] } satisfies VendorQuote;
  const open = lead('a', { publicRef: 'LD-1', title: '20 units of AC servicing', quotes: [quote], photos: [{ url: 'x', label: 'Photo 1' }], brief: { problem: 'leak' }, chatId: 'c' });
  it('keeps what the list does not carry, and takes the new state of the quote', () => {
    const merged = mergeLead(open, lead('a', { status: 'quoted', photos: [], activeQuote: { id: 'q', status: 'viewed', amountMinor: 200, kind: 'custom', validUntil: null } }));
    expect(merged).toMatchObject({ status: 'quoted', publicRef: 'LD-1', title: '20 units of AC servicing', chatId: 'c', brief: { problem: 'leak' }, photos: [{ url: 'x' }], quotes: [{ id: 'q', status: 'viewed', amountMinor: 200 }] });
    expect(mergeLead(undefined, open)).toBe(open);
  });
});
