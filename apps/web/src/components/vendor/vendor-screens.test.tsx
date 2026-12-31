import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VendorBooking, VendorLead } from '../../lib/vendor/types';

(globalThis as { React?: typeof React }).React = React;

const store = vi.hoisted(() => ({ ready: true, draft: { status: 'approved', serviceRateCards: [], rateCards: [] }, leads: [] as unknown[], bookings: [] as unknown[], leadsState: 'ready', bookingsState: 'ready', deskError: null, deskLoading: false, refreshDesk: async () => undefined, usingMockFallback: false, profileId: 'p', upsertLead: () => undefined, setLeadStatus: () => undefined }));
const params = vi.hoisted(() => ({ value: '' }));
vi.mock('../../lib/vendor/vendor-store', () => ({ useVendorStore: () => store }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => undefined }), usePathname: () => '/vendor/bookings/', useSearchParams: () => new URLSearchParams(params.value) }));
vi.mock('../../lib/supabase-browser', () => ({ webSupabaseEnabled: () => true }));
vi.mock('../../lib/vendor/use-vendor-plan-allowances', () => ({ useVendorPlanAllowances: () => ({ leadRemaining: 1, leadLimit: 20 }) }));
vi.mock('../booking/booking-panel', () => ({ BookingPanel: () => null }));

import { remoteLeadToVendorLead } from '../../lib/vendor/vendor-quotes-remote';
import { LeadDetailPanel } from './lead-detail-panel';
import { LeadsInbox } from './leads-inbox';
import { VendorBookings } from './vendor-bookings';

const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const row = (over: object = {}) => ({ id: 'l1', status: 'sent', request_id: 'r1', payload: { summary: 'home-care · apartment · 3 units of AC servicing · 2026-12-20 · lagos:lekki-phase-1\nMode: relay' }, expires_at: hours(5.5), created_at: hours(-2), category_slug: 'home-care', area_slug: 'lagos:lekki-phase-1', ...over });
const lead = (over: Partial<VendorLead> = {}): VendorLead => ({ ...remoteLeadToVendorLead(row()), ...over });
const booking = (over: Partial<VendorBooking> = {}): VendorBooking => ({ id: 'b1', leadId: 'r1', title: 'AC servicing', amountMinor: 0, when: hours(-48), status: 'upcoming', kind: 'booking', currentStage: 'visit', nextActionKey: 'vendor_arrive', visitAt: '2099-01-02T15:00:00Z', serviceName: 'Home care', area: 'Lekki Phase 1', ...over });
const detail = (l: VendorLead) => renderToStaticMarkup(<LeadDetailPanel lead={l} onAskStatus={() => undefined} onBack={() => undefined} />);

beforeEach(() => {
  params.value = '';
  Object.assign(store, { leads: [], bookings: [], leadsState: 'ready', bookingsState: 'ready' });
});

describe('the bookings page', () => {
  const show = () => renderToStaticMarkup(<VendorBookings />);
  it('shows grey cards while loading, and says when it could not load', () => {
    store.bookingsState = 'loading';
    expect(show()).toContain('Loading your bookings');
    expect(show()).not.toContain('No bookings yet');
    store.bookingsState = 'failed';
    expect(show()).toMatch(/Could not load your bookings\..*Try again/s);
    store.bookingsState = 'ready';
    expect(show()).toContain('No bookings yet');
  });
  it('writes the visit, the next step and no price before there is one', () => {
    store.bookings = [booking(), booking({ id: 'b2', leadId: 'r2', title: 'Deep clean', amountMinor: 23_000_000, currentStage: 'service', nextActionKey: 'waiting_for_payment' })];
    const html = show();
    expect(html).toContain('Fri 2 Jan, 16:00');
    expect(html).toContain('Check in');
    expect(html).toContain('₦230,000');
    // The two payout tiles may say zero; a card never does.
    expect(html.slice(html.indexOf('<ul'))).not.toMatch(/₦0|vendor_arrive|waiting_for/);
  });
  it('keeps the older ones behind one line, and says what to try when nothing matches', () => {
    store.bookings = [booking({ when: hours(-24 * 200), visitAt: null, nextActionKey: 'send_job_price' })];
    params.value = 'tab=needs_action';
    expect(show()).toMatch(/Try another tab or clear the filters\..*Older: 1 booking from more than 90 days ago/s);
  });
});

describe('the leads page', () => {
  const show = () => renderToStaticMarkup(<LeadsInbox />);
  it('shows a new lead with its real category, area, time left and two buttons', () => {
    store.leads = [lead()];
    const html = show();
    expect(html).toMatch(/Home care.*New · 5 h left.*3 units of AC servicing.*Lekki Phase 1.*Send quote.*Decline/s);
    expect(html).toContain('1 lead alert left this month.');
    expect(html).not.toMatch(/home-care|lagos:|2026-12-20|buyer alias|stay under Quoted/i);
  });
  it('fades an ended lead and gives it no buttons', () => {
    store.leads = [lead({ status: 'expired', area: null })];
    params.value = 'filter=expired';
    const html = show();
    expect(html).toMatch(/Expired.*Area not given.*This lead has closed\./s);
    expect(html).not.toMatch(/Send quote|Decline<|Lekki/);
  });
});

describe('one lead', () => {
  it('has the dates in words, the buyer’s words without the internal ones, and the quote buttons', () => {
    const html = detail(lead({ publicRef: 'LD-7K2M' }));
    expect(html).toMatch(/Buyer needs it.*20 Dec 2026.*Quote before/s);
    expect(html).toMatch(/Offer a visit first.*Ask a question.*Reference \(for support\).*LD-7K2M.*Decline.*Send quote/s);
    expect(html).not.toMatch(/Mode:|relay|Deadline|home-care/);
  });
  it('hides every way to quote once it has ended, was declined, or is booked', () => {
    for (const status of ['expired', 'declined', 'accepted', 'booked', 'completed', 'cancelled'] as const) {
      expect(detail(lead({ status, chatId: 'c' }))).not.toMatch(/Send quote|Decline<|Offer a visit|Ask a question/);
    }
    store.bookings = [booking({ amountMinor: 1_000_000 })];
    const html = detail(lead({ status: 'booked' }));
    expect(html).toMatch(/Booking value.*₦10,000.*Visit.*Fri 2 Jan, 16:00.*Open chat.*\/vendor\/bookings\/detail\/\?id=r1.*Open booking/s);
  });
  it('names earlier prices and quote types in plain words', () => {
    const revision = (n: number, amountMinor: number) => ({ revision: n, amountMinor, breakdown: {}, message: '', createdByChannel: 'app', createdAt: hours(-3) });
    const html = detail(lead({ status: 'quoted', quotes: [{ id: 'q', status: 'viewed', kind: 'rate_card', amountMinor: 1_200_000, breakdown: {}, message: '', revision: 2, validUntil: hours(4), createdByChannel: 'app', createdAt: hours(-4), revisions: [revision(1, 1_000_000), revision(2, 1_200_000)] }] }));
    expect(html).toMatch(/Seen by the buyer.*₦12,000.*From your rate card.*Withdraw quote.*Earlier versions \(1\).*₦10,000/s);
    expect(html).not.toMatch(/Rev 1|r1 |rate_card/);
  });
});
