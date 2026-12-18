import type { VendorEventKind } from './vendor-events';
import type { VendorStatusKind } from './vendor-status';

/**
 * Example rows for the previews and the tests. Each vendor row has the shape of a real notifications row
 * (event_type, title, body, url) plus the facts vendor_event_email_facts returns for it. Invented names only.
 * The previews render these through the same function the Edge Function calls, so what you see is what is sent.
 */

export const PREVIEW_NOW = new Date('2026-12-18T10:00:00Z');

export type PreviewVendorRow = {
  kind: VendorEventKind;
  eventType: string;
  title: string;
  body: string;
  url: string;
  facts: Record<string, unknown>;
};

const LEAD = 'c1f0a7de-5b1e-4b8e-9a53-0f2f1d6a7e11';
const CHAT = '5d2c8a90-3a1b-4c7e-8e5f-9b0a1c2d3e4f';
const BOOKING = '8e7d6c5b-4a39-4281-9f10-a1b2c3d4e5f6';

export const PREVIEW_VENDOR_ROWS: readonly PreviewVendorRow[] = [
  {
    kind: 'new_lead',
    eventType: 'vendor_lead',
    title: 'New lead',
    // The real body is the first 120 characters of the request summary, which can run into the budget line.
    body: 'Cleaning · Deep cleaning\nDeep cleaning × 2, Window cleaning × 1\nNeeded: 20 Dec 2026, 09:00\nLekki Phase 1, Lagos\nBudget: ₦45,000',
    url: '/vendor/leads/',
    facts: {
      eventType: 'vendor_lead',
      leadId: LEAD,
      requestTitle: 'Deep clean before we move in',
      service: 'Deep cleaning × 2, Window cleaning × 1',
      area: 'Lekki Phase 1',
      needed: 'Sun 20 Dec 2026, 09:00',
      expiresAt: '2026-12-18T15:00:00Z',
      inspectionRequested: true,
      inspectionWhen: 'Thu 17 Dec 2026, 10:30',
    },
  },
  {
    kind: 'lead_reminder',
    eventType: 'lead_reminder',
    title: 'A lead is still waiting',
    body: 'Cleaning for Lekki. Budget: ₦45,000.',
    url: '/vendor/leads/',
    facts: {
      eventType: 'lead_reminder',
      leadId: LEAD,
      requestTitle: 'Deep clean before we move in',
      service: 'Deep cleaning × 2, Window cleaning × 1',
      area: 'lekki-phase-1',
      needed: 'Sun 20 Dec 2026, 09:00',
      expiresAt: '2026-12-18T12:30:00Z',
    },
  },
  {
    kind: 'buyer_message',
    eventType: 'chat_message',
    title: 'New message',
    body: 'Can you come earlier on Sunday?',
    url: '/vendor/chat/',
    facts: { eventType: 'chat_message', conversationId: CHAT, leadId: LEAD, requestTitle: 'Deep clean before we move in', buyerFirstName: 'Ada' },
  },
  {
    kind: 'quote_accepted',
    eventType: 'quote_accepted',
    title: 'Your quote was accepted',
    body: 'A buyer accepted your quote.',
    url: '/vendor/quotes/',
    facts: { eventType: 'quote_accepted', requestTitle: 'Deep clean before we move in', buyerFirstName: 'Ada', quoteTotalMinor: 4200000, currency: 'NGN' },
  },
  {
    kind: 'quote_closed',
    eventType: 'quote_closed',
    title: 'Another quote was chosen',
    body: 'The buyer chose another vendor.',
    url: '/vendor/quotes/',
    facts: { eventType: 'quote_closed', requestTitle: 'Deep clean before we move in', quoteTotalMinor: 4500000, currency: 'NGN' },
  },
  {
    kind: 'booking_confirmed',
    eventType: 'booking.paid',
    title: 'Booking confirmed',
    body: 'A buyer paid. The booking is confirmed.',
    url: '/vendor/bookings/',
    facts: { eventType: 'booking.paid', bookingId: BOOKING, requestTitle: 'Deep clean before we move in', area: 'Lekki Phase 1', when: 'Sun 20 Dec 2026, 09:00' },
  },
  {
    kind: 'visit_reminder',
    eventType: 'visit_reminder',
    title: 'Visit tomorrow',
    body: 'You have a visit tomorrow.',
    url: '/vendor/bookings/',
    facts: { eventType: 'visit_reminder', bookingId: BOOKING, requestTitle: 'Two-bedroom flat repaint', area: 'Victoria Island', when: 'Fri 18 Dec 2026, 14:00' },
  },
  {
    kind: 'payout',
    eventType: 'payout.sent',
    title: 'Payout sent',
    body: 'We sent your payout.',
    url: '/vendor/earnings/',
    facts: { eventType: 'payout.sent', amountMinor: 3780000, currency: 'NGN' },
  },
  {
    kind: 'plan_allowance',
    eventType: 'wa_allowance_low',
    title: 'WhatsApp allowance low',
    body: 'You are running low.',
    url: '/vendor/plan/',
    facts: { eventType: 'wa_allowance_low', planName: 'Growth' },
  },
  {
    kind: 'account',
    eventType: 'vendor_bank_verified',
    title: 'Bank account verified',
    body: 'Your bank account is verified.',
    url: '/vendor/account/payout/',
    facts: { eventType: 'vendor_bank_verified' },
  },
];

export const PREVIEW_VENDOR_STATUS_ROWS: Readonly<Record<VendorStatusKind, { title: string; body: string }>> = {
  submitted: { title: 'We are checking your profile', body: 'We got your documents. We tell you as soon as the check is done.' },
  needs_info: { title: 'We need a bit more from you', body: 'Your business registration photo is not clear. Send it again.' },
  approved: { title: 'You are approved', body: 'Your profile is approved. You can receive leads now.' },
  reinstated: { title: 'Your account is back', body: 'We restored your vendor account. New leads reach you again.' },
  rejected: { title: 'We could not approve your profile', body: 'We could not match your documents to your business name.' },
  suspended: { title: 'Your vendor account is paused', body: 'We paused your account while we look into a report.' },
};
