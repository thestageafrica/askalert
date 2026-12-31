import { describe, expect, it } from 'vitest';
import type { BookingPlanView } from '@askalert/core';
import {
  BOOKING_WA_RULES,
  bookingButtonHash,
  bookingInteractivePayload,
  bookingRulesFor,
  bookingTemplateFor,
  bookingTemplateValues,
  buttonTitle,
  composeBookingMessage,
  decideBookingDelivery,
  parseBookingInput,
  signBookingButton,
  verifyBookingButton,
  waActions,
  yesNo,
} from './booking-wa';

const SECRET = 'test-secret-not-real';
const BUYER = '11111111-1111-4111-8111-111111111111';
const VENDOR = '22222222-2222-4222-8222-222222222222';
const BOOKING = '33333333-3333-4333-8333-333333333333';
const NOW = Date.parse('2026-12-10T10:00:00Z');

function plan(over: Partial<BookingPlanView> = {}): BookingPlanView {
  return {
    booking_id: BOOKING,
    current_stage: 'job_price',
    state_version: 7,
    caller_role: 'buyer',
    stages: [],
    change_requests: [],
    timeline: [],
    inspection_fee_minor: 500000,
    credited_fee_minor: 500000,
    job_price_minor: 4500000,
    balance_minor: 4000000,
    next_action: {
      key: 'accept_job_price',
      amount_minor: 4000000,
      secondary: [{ key: 'negotiate_job_price' }, { key: 'decline_job_price' }],
    },
    ...over,
  };
}

describe('button tokens', () => {
  const claims = { bookingId: BOOKING, action: 'accept_job_price', stateVersion: 7, expiresAtMs: NOW + 1000 * 60 };

  it('round trips for the person it was issued to, and fits a WhatsApp button id', async () => {
    const token = await signBookingButton(SECRET, BUYER, claims);
    expect(token.length).toBeLessThanOrEqual(256);
    const out = await verifyBookingButton(SECRET, BUYER, token, NOW);
    expect(out.ok && out.claims).toEqual({ ...claims, expiresAtMs: Math.floor(claims.expiresAtMs / 1000) * 1000 });
  });
  it('does nothing for anyone else (a forwarded button)', async () => {
    const token = await signBookingButton(SECRET, BUYER, claims);
    expect(await verifyBookingButton(SECRET, VENDOR, token, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });
  it('refuses a changed token, a wrong secret and an expired button', async () => {
    const token = await signBookingButton(SECRET, BUYER, claims);
    const tampered = token.replace(/\.[^.]+$/, '.AAAAAAAAAAAAAAAAAAAAAA');
    expect((await verifyBookingButton(SECRET, BUYER, tampered, NOW)).ok).toBe(false);
    expect((await verifyBookingButton('other', BUYER, token, NOW)).ok).toBe(false);
    expect(await verifyBookingButton(SECRET, BUYER, token, NOW + 1000 * 3600)).toEqual({ ok: false, reason: 'expired' });
  });
  it('ignores ids that are not booking buttons', async () => {
    expect(await verifyBookingButton(SECRET, BUYER, 'choose:abc', NOW)).toEqual({ ok: false, reason: 'not_booking_button' });
  });
  it('hashes the same token to the same value, so a repeat tap is recognised', async () => {
    const t = await signBookingButton(SECRET, BUYER, claims);
    expect(await bookingButtonHash(t)).toBe(await bookingButtonHash(t));
  });
});

describe('the message is written from the plan', () => {
  it('shows the job price breakdown and three buttons with short titles', () => {
    const m = composeBookingMessage({
      plan: plan(),
      role: 'buyer',
      eventKey: 'job_price_sent',
      event: { id: 'e1', amount_minor: 4500000, at: '2026-12-10T09:00:00Z' },
      vendorName: 'Iconberg',
      serviceName: 'AC servicing',
      appUrl: 'https://www.askalert.com',
    });
    expect(m.body).toContain('Iconberg sent a job price');
    expect(m.body).toMatch(/Job price: ₦45,000/);
    expect(m.body).toMatch(/credited: -₦5,000/);
    expect(m.body).toMatch(/You pay: ₦40,000/);
    expect(m.actions.map((a) => buttonTitle(a))).toEqual(['Accept and pay', 'Negotiate', 'Decline']);
    for (const a of m.actions) expect(buttonTitle(a).length).toBeLessThanOrEqual(20);
  });
  it('sends a plain note when there is nothing to press', () => {
    const m = composeBookingMessage({
      plan: plan({ next_action: { key: 'waiting_for_job_price' } }),
      role: 'buyer',
      eventKey: 'visit_done',
      event: { id: 'e2', at: '2026-12-10T09:00:00Z' },
      vendorName: 'Iconberg',
      appUrl: 'https://www.askalert.com',
    });
    expect(m.infoOnly).toBe(true);
  });
  it('never contains a raw code or a phone number', () => {
    const m = composeBookingMessage({
      plan: plan(),
      role: 'buyer',
      eventKey: 'something_brand_new',
      event: { id: 'e3', at: '2026-12-10T09:00:00Z' },
      appUrl: 'https://www.askalert.com',
    });
    expect(m.body).not.toMatch(/[a-z]+_[a-z]+/);
    expect(m.body).not.toMatch(/\+?234\d{8,}/);
  });
  it('pay actions become a Pay button with the amount in the title', () => {
    const p = plan({ next_action: { key: 'pay_inspection_fee', purpose: 'inspection_fee', amount_minor: 500000, secondary: [{ key: 'skip_inspection' }] } });
    expect(waActions(p).map(buttonTitle)).toEqual(['Pay ₦5,000', 'Skip inspection']);
  });
  it('a disabled action is not offered', () => {
    const p = plan({ next_action: { key: 'confirm_job_done', secondary: [{ key: 'negotiate_job_price', disabled: true }] } });
    expect(waActions(p).map((a) => a.key)).toEqual(['confirm_job_done']);
  });
});

describe('who is told', () => {
  it('has a rule for each row of the WhatsApp table', () => {
    for (const key of ['booking_initialized', 'skip_inspection_requested', 'inspection_fee_paid', 'job_price_sent', 'change_requested', 'vendor_marked_done', 'job_auto_confirm_reminder', 'visit_reminder_24h']) {
      expect(BOOKING_WA_RULES[key]?.length, key).toBeGreaterThan(0);
    }
  });
  it('a buyer asking to skip is told to the vendor, and a vendor offering to skip to the buyer', () => {
    expect(BOOKING_WA_RULES.skip_inspection_requested!.map((r) => r.to).sort()).toEqual(['buyer', 'vendor']);
  });
});

describe('inside and outside the window', () => {
  const base = { optedOutAt: null, quietHours: false, urgent: false, kind: 'job_price_ready' as const, role: 'buyer' as const, nowMs: NOW };
  it('inside the window: free text with buttons', () => {
    expect(decideBookingDelivery({ ...base, lastInboundAt: '2026-12-10T08:00:00Z' })).toEqual({ action: 'interactive' });
  });
  it('outside the window: the approved template', () => {
    const d = decideBookingDelivery({ ...base, lastInboundAt: '2026-12-08T08:00:00Z' });
    expect(d).toEqual({ action: 'template', event: 'job_price_ready', name: 'askalert_job_price_ready' });
  });
  it('quiet hours keep ordinary messages until 07:00 but not payment confirmations', () => {
    const night = Date.parse('2026-12-10T21:30:00Z');
    const seven = '2026-12-11T06:00:00.000Z';
    expect(decideBookingDelivery({ ...base, nowMs: night, lastInboundAt: '2026-12-10T21:00:00Z', quietHours: true })).toEqual({ action: 'interactive', notBefore: seven });
    // Open now, closed by the morning: the template is what will go.
    expect(decideBookingDelivery({ ...base, nowMs: night, lastInboundAt: '2026-12-09T23:00:00Z', quietHours: true })).toMatchObject({ action: 'template', notBefore: seven });
    const d = decideBookingDelivery({ ...base, lastInboundAt: null, quietHours: true, urgent: true, kind: 'payment_received' });
    expect(d.action).toBe('template');
  });
  it('an opted-out person gets nothing', () => {
    expect(decideBookingDelivery({ ...base, lastInboundAt: '2026-12-10T08:00:00Z', optedOutAt: '2026-12-01T00:00:00Z' })).toEqual({ action: 'skip', reason: 'opted_out' });
  });
  it('an info note outside the window has no template, and is queued so that it is counted', () => {
    expect(decideBookingDelivery({ ...base, kind: 'info', lastInboundAt: null })).toEqual({ action: 'no_template' });
  });
});

describe('outbox rows', () => {
  it('carry the template fallback only as data and keep values short and free of contact details', () => {
    const values = bookingTemplateValues({ kind: 'job_price_ready', plan: plan(), firstName: 'Ada', vendorName: 'Iconberg Ltd', serviceName: 'AC servicing', amountMinor: 4500000 });
    expect(values).toMatchObject({ name: 'Ada', vendor_first_name: 'Iconberg', amount: '₦45,000' });
    for (const v of Object.values(values)) expect(v.length).toBeLessThanOrEqual(60);
    const row = bookingInteractivePayload({
      body: 'x', buttons: [{ id: 'bk1.a.b', title: 'Accept' }], bookingId: BOOKING, eventId: 'e1', kind: 'job_price_ready',
      templateName: 'askalert_job_price_ready', templateEvent: 'job_price_ready', templateValues: values,
    });
    expect(row.kind).toBe('buttons');
    expect(JSON.stringify(row)).not.toMatch(/\+234|@/);
  });
});

describe('what a person types back', () => {
  it('reads a complete vendor price', () => {
    const r = parseBookingInput('price', '₦45,000 materials included, no transport');
    expect(r).toMatchObject({ ok: true, amountMinor: 4500000, includesMaterials: true, includesTransport: false, confidence: 'high' });
  });
  it('reads the example the vendor is shown: "transport not" means transport is not included, and the rest is kept as terms', () => {
    const r = parseBookingInput('price', '₦45,000, materials included, transport not, workmanship not, can start tomorrow');
    expect(r).toMatchObject({ ok: true, amountMinor: 4500000, includesMaterials: true, includesTransport: false, confidence: 'high' });
    expect(r.ok && r.conditions).toBe('materials included, transport not, workmanship not, can start tomorrow');
  });
  it('asks one question when materials were not mentioned', () => {
    const r = parseBookingInput('price', '45k');
    expect(r.ok && r.confidence).toBe('low');
    expect(r.ok && r.question).toMatch(/materials/);
  });
  it('reads 45k and 1.2m', () => {
    expect(parseBookingInput('counter_amount', '38k')).toMatchObject({ amountMinor: 3800000 });
    expect(parseBookingInput('counter_amount', '₦1.2m')).toMatchObject({ amountMinor: 120000000 });
  });
  it('asks for an amount when there is none', () => {
    expect(parseBookingInput('price', 'I will send it later')).toEqual({ ok: false, reason: 'no_amount' });
  });
  it('extra work needs the amount and a reason', () => {
    expect(parseBookingInput('extra_work', '₦8,000 for a new pipe fitting')).toMatchObject({ ok: true, amountMinor: 800000, confidence: 'high' });
    const low = parseBookingInput('extra_work', '8000');
    expect(low.ok && low.confidence).toBe('low');
  });
  it('yes and no, in English and Pidgin', () => {
    expect(yesNo('Yes')).toBe(true);
    expect(yesNo('e dey included')).toBe(true);
    expect(yesNo('no')).toBe(false);
    expect(yesNo('e no dey')).toBe(false);
    expect(yesNo('maybe')).toBeNull();
  });
});

describe('the arrival code', () => {
  const base = { eventKey: 'inspection_fee_paid', event: { id: 'e2', amount_minor: 500000, at: '2026-12-10T09:00:00Z' }, vendorName: 'Iconberg', serviceName: 'AC servicing', appUrl: 'https://www.askalert.com' };

  it('goes to the buyer in the payment confirmation and the reminders', () => {
    const p = plan({ current_stage: 'visit', arrival_code: '4821', next_action: { key: 'waiting_for_visit' } });
    expect(composeBookingMessage({ ...base, plan: p, role: 'buyer' }).body).toContain('Arrival code: 4821');
    expect(composeBookingMessage({ ...base, eventKey: 'visit_reminder_2h', plan: p, role: 'buyer' }).body).toContain('4821');
  });

  it('is explained once in the buyer message: the instruction is not given in the action text and again beside the code', () => {
    const p = plan({ current_stage: 'visit', arrival_code: '4821', next_action: { key: 'waiting_for_visit', visit_at: '2026-12-20T09:00:00Z' } });
    for (const eventKey of ['inspection_fee_paid', 'visit_reminder_24h', 'visit_reminder_2h']) {
      const body = composeBookingMessage({ ...base, eventKey, plan: p, role: 'buyer' }).body;
      expect(body.match(/arrival code/gi) ?? [], eventKey).toHaveLength(1);
      expect(body).toContain('Arrival code: 4821. Give it to the vendor when they arrive.');
    }
  });

  it('keeps the instruction in the action text when the message does not carry the code', () => {
    const p = plan({ current_stage: 'job_price', next_action: { key: 'waiting_for_visit', visit_at: '2026-12-20T09:00:00Z' } });
    const body = composeBookingMessage({ ...base, eventKey: 'visit_time_set', plan: p, role: 'buyer' }).body;
    expect(body.match(/arrival code/gi) ?? []).toHaveLength(1);
  });

  it('is never written into a message for the vendor, even if a plan carried it', () => {
    const p = plan({ current_stage: 'visit', caller_role: 'vendor', arrival_code: '4821', next_action: { key: 'waiting_for_visit' } });
    expect(composeBookingMessage({ ...base, plan: p, role: 'vendor' }).body).not.toContain('4821');
  });

  it('is not repeated in unrelated messages or after the visit stage', () => {
    const p = plan({ current_stage: 'visit', arrival_code: '4821', next_action: { key: 'waiting_for_visit' } });
    expect(composeBookingMessage({ ...base, eventKey: 'job_price_sent', plan: p, role: 'buyer' }).body).not.toContain('4821');
    expect(composeBookingMessage({ ...base, plan: plan({ current_stage: 'job_price', arrival_code: '4821' }), role: 'buyer' }).body).not.toContain('4821');
  });
});

describe('checking in with the code from the chat', () => {
  it('offers the code button, even before the check-in window opens', () => {
    const p = plan({ current_stage: 'visit', caller_role: 'vendor', next_action: { key: 'vendor_arrive', disabled: true } });
    expect(waActions(p).map(buttonTitle)).toEqual(['Enter visit code']);
  });
  it('answers the vendor after check-in, so the next button arrives', () => {
    for (const key of ['vendor_arrived', 'vendor_code_added']) {
      expect(BOOKING_WA_RULES[key]?.some((r) => r.to === 'vendor'), key).toBe(true);
    }
  });
  it('reads a 4-digit code and nothing else', () => {
    expect(parseBookingInput('visit_code', 'code is 48 21')).toMatchObject({ ok: true, code: '4821' });
    for (const text of ['123', '12345', '08012345678', 'I am here', '4821 or 9999']) {
      expect(parseBookingInput('visit_code', text), text).toEqual({ ok: false, reason: 'no_code' });
    }
  });
});

describe('visit scheduling', () => {
  it('has a rule for every visit event, and the vendor no-show alert is urgent', () => {
    for (const key of ['visit_time_set', 'visit_rescheduled', 'visit_change_requested', 'visit_change_declined', 'visit_vendor_no_show', 'visit_buyer_no_show', 'visit_no_evidence', 'visit_conflict']) {
      expect(BOOKING_WA_RULES[key]?.length, key).toBeGreaterThan(0);
    }
    expect(BOOKING_WA_RULES.visit_vendor_no_show!.find((r) => r.to === 'buyer')?.urgent).toBe(true);
  });
  it('a reschedule request offers accept and keep, never a typed date', () => {
    const p = plan({ next_action: { key: 'respond_visit_change', secondary: [{ key: 'accept_visit_change' }, { key: 'decline_visit_change' }] } });
    expect(waActions(p).map((a) => a.key)).toEqual(['accept_visit_change', 'decline_visit_change']);
    expect(waActions(p).map(buttonTitle)).toEqual(['Accept new time', 'Keep current time']);
  });
  it('actions that need a date are left to the app', () => {
    const p = plan({ next_action: { key: 'set_visit_time', secondary: [{ key: 'propose_reschedule' }, { key: 'cancel_visit' }] } });
    expect(waActions(p)).toEqual([]);
  });
  it('the buyer can tap Ready from WhatsApp', () => {
    const p = plan({ next_action: { key: 'buyer_ready' } });
    expect(waActions(p).map(buttonTitle)).toEqual(['I am ready']);
  });
});

describe('later visit reminders on WhatsApp', () => {
  const base = { event: { id: 'e9', at: '2026-12-10T09:00:00Z' }, vendorName: 'Iconberg', serviceName: 'AC servicing', appUrl: 'https://www.askalert.com' };

  it('tells both sides at 1 hour and at the visit time, and the late note goes to both', () => {
    for (const key of ['visit_reminder_1h', 'visit_reminder_start']) {
      expect(bookingRulesFor(key, 'buyer')?.kind).toBe('inspection_reminder');
      expect(bookingRulesFor(key, 'vendor')?.kind).toBe('inspection_reminder');
    }
    expect(bookingRulesFor('visit_reminder_late', 'buyer')?.kind).toBe('visit_late');
    expect(bookingRulesFor('visit_reminder_late', 'vendor')?.kind).toBe('visit_late');
  });

  it('uses its own approved template for each side of a late visit', () => {
    expect(bookingTemplateFor('visit_late', 'buyer')?.name).toBe('askalert_visit_late_buyer');
    expect(bookingTemplateFor('visit_late', 'vendor')?.name).toBe('askalert_visit_late_vendor');
  });

  it('fills the late template with short values and no contact details', () => {
    const v = bookingTemplateValues({ kind: 'visit_late', plan: plan(), firstName: 'Ada', vendorName: 'Iconberg Ltd', serviceName: 'AC servicing', visitAt: '2026-12-10T09:00:00Z' });
    expect(Object.keys(v).sort()).toEqual(['name', 'service', 'vendor_first_name', 'visit_time']);
    expect(v.vendor_first_name).toBe('Iconberg');
  });

  it('words the late line for each side and never shows it as a generic update', () => {
    const p = plan({ current_stage: 'visit', next_action: { key: 'waiting_for_visit' } });
    const buyer = composeBookingMessage({ ...base, eventKey: 'visit_reminder_late', plan: p, role: 'buyer' }).body;
    expect(buyer).toContain('has not checked in');
    const vendorPlan = plan({ current_stage: 'visit', caller_role: 'vendor', next_action: { key: 'waiting_for_visit' } });
    expect(composeBookingMessage({ ...base, eventKey: 'visit_reminder_late', plan: vendorPlan, role: 'vendor' }).body).toContain('You have not checked in');
    expect(composeBookingMessage({ ...base, eventKey: 'visit_reminder_1h', plan: p, role: 'buyer' }).body).not.toContain('Booking updated');
  });
});

describe('the inspection fee note and the job payment note', () => {
  it('sends the buyer a note about the inspection fee, with the service and the visit time', () => {
    expect(bookingRulesFor('inspection_fee_paid', 'buyer')?.kind).toBe('inspection_paid');
    expect(bookingTemplateFor('inspection_paid', 'buyer')?.name).toBe('askalert_inspection_fee_receipt');
    const v = bookingTemplateValues({ kind: 'inspection_paid', plan: plan(), firstName: 'Ada', vendorName: 'Iconberg Ltd', serviceName: 'AC servicing', amountMinor: 500000, visitAt: '2026-12-13T09:00:00Z' });
    expect(Object.keys(v).sort()).toEqual(['amount', 'booking_ref', 'name', 'service', 'vendor_first_name', 'visit', 'visit_when']);
    expect(v.service).toBe('AC servicing');
    expect(v.visit_when).toMatch(/^13 Dec at /);
    expect(v.booking_ref).toMatch(/^BK-/);
      });

  it('says so plainly when the visit time is not set yet', () => {
    const v = bookingTemplateValues({ kind: 'inspection_paid', plan: plan(), firstName: 'Ada', vendorName: 'Iconberg', serviceName: 'AC servicing', amountMinor: 500000 });
    expect(v.visit_when).toBe('a time to be agreed with the vendor');
    expect(v.visit).toBe('to be agreed with the vendor');
  });

  it('never shows the visit date as the date of a paid job', () => {
    const v = bookingTemplateValues({ kind: 'payment_received', plan: plan(), firstName: 'Ada', serviceName: 'AC servicing', visitAt: '2026-12-13T09:00:00Z' });
    expect(v.service).toBe('AC servicing');
    expect(v.date).not.toMatch(/Dec/);
  });
});
