import { describe, expect, it } from 'vitest';
import {
  actionCopy,
  bookingPlanSchema,
  cleanTitle,
  eventLine,
  phoneSegments,
  serviceHeadline,
  timelineLines,
  type BookingPlan,
} from './booking-plan';

const INSPECTION_STAGES = ['request_sent', 'quotes', 'vendor_chosen', 'inspection_fee', 'visit', 'job_price', 'pay_balance', 'service', 'done'];
const FIXED_STAGES = ['request_sent', 'quotes', 'vendor_chosen', 'pay', 'service', 'done'];

function plan(over: Partial<BookingPlan> & { keys?: string[]; current?: string } = {}): BookingPlan {
  const keys = over.keys ?? INSPECTION_STAGES;
  const current = over.current ?? 'inspection_fee';
  const idx = keys.indexOf(current);
  return bookingPlanSchema.parse({
    booking_id: 'b1',
    quote_type: 'inspection_first',
    current_stage: current,
    state_version: 3,
    inspection_fee_minor: 500000,
    caller_role: 'buyer',
    stages: keys.map((k, i) => ({ key: k, status: i < idx ? 'done' : i === idx ? 'current' : 'upcoming' })),
    next_action: { key: 'pay_inspection_fee', purpose: 'inspection_fee', amount_minor: 500000, secondary: [{ key: 'skip_inspection' }] },
    timeline: [],
    ...over,
  });
}

describe('stage bar on a phone', () => {
  it('groups an inspection-first plan into six segments with the Inspection group', () => {
    const seg = phoneSegments(plan().stages);
    expect(seg.map((s) => s.label)).toEqual(['Request', 'Quotes', 'Inspection', 'Pay', 'Service', 'Done']);
    expect(seg.find((s) => s.label === 'Inspection')?.status).toBe('current');
  });
  it('has no Inspection group for a fixed-price booking', () => {
    const seg = phoneSegments(plan({ keys: FIXED_STAGES, current: 'pay' }).stages);
    expect(seg.map((s) => s.label)).toEqual(['Request', 'Quotes', 'Pay', 'Service', 'Done']);
  });
  it('marks a fully skipped group as skipped', () => {
    const stages = plan().stages.map((s) => (['inspection_fee', 'visit', 'job_price'].includes(s.key) ? { ...s, status: 'skipped' as const } : s));
    expect(phoneSegments(stages).find((s) => s.label === 'Inspection')?.status).toBe('skipped');
  });
});

describe('the Iconberg booking', () => {
  it('reads as Pay inspection fee ₦5,000 at the inspection fee stage', () => {
    const p = plan();
    expect(actionCopy(p, p.next_action!).button).toMatch(/^Pay inspection fee\s?₦5,000$/);
  });
  it('shows the credit and the balance when the job price arrives', () => {
    const p = plan({
      current: 'job_price',
      credited_fee_minor: 500000,
      job_price_minor: 4500000,
      balance_minor: 4000000,
      next_action: { key: 'accept_job_price', amount_minor: 4000000 },
    });
    const copy = actionCopy(p, p.next_action!);
    expect(copy.button).toMatch(/Accept and pay\s?₦40,000/);
    expect(copy.body).toMatch(/₦5,000 inspection fee is credited/);
  });
});

describe('words, never codes', () => {
  const keys = [
    'booking_initialized', 'vendor_chosen', 'inspection_fee_due', 'inspection_fee_paid', 'visit_done', 'job_price_sent',
    'job_price_accepted', 'balance_payment_applied', 'service_payment_applied', 'skip_inspection_requested', 'change_requested',
    'payment_refunded', 'something_new_we_never_heard_of',
  ];
  it.each(keys)('event %s has a plain line', (k) => {
    const line = eventLine({ id: '1', event_key: k, amount_minor: 500000, at: '2026-12-10T10:00:00Z', actor_role: 'buyer' }, 'buyer', 'Iconberg');
    expect(line).not.toMatch(/_/);
    expect(line.length).toBeGreaterThan(3);
  });
  it('names the amount and the vendor', () => {
    expect(eventLine({ id: '1', event_key: 'inspection_fee_paid', amount_minor: 500000, at: 'x' }, 'buyer')).toMatch(/Inspection fee paid\s?₦5,000/);
    expect(eventLine({ id: '1', event_key: 'vendor_chosen', at: 'x' }, 'buyer', 'Iconberg')).toBe('You chose Iconberg');
    expect(eventLine({ id: '1', event_key: 'job_confirmed_done', at: 'x' }, 'buyer')).toBe('Job completed');
  });
  it('drops duplicate lines', () => {
    const e = { id: '1', event_key: 'inspection_fee_paid', amount_minor: 500000, at: '2026-12-10T10:00:00.000Z' };
    const lines = timelineLines(plan({ timeline: [e, { ...e, id: '2' }] }), 'Iconberg');
    expect(lines).toHaveLength(1);
  });
});

describe('header', () => {
  it('says AC servicing, 10 items', () => {
    expect(serviceHeadline([{ name: 'AC servicing', quantity: 10 }], 'home-care')).toBe('AC servicing, 10 items');
  });
  it('never shows a raw slug', () => {
    expect(serviceHeadline(undefined, 'home-care')).toBe('Home care');
    expect(cleanTitle('Kitchen leak')).toBe('Kitchen leak');
  });
});

describe('a plan with empty fields still reads', () => {
  it('accepts null in optional action fields and an event meta that is not an object', () => {
    const parsed = bookingPlanSchema.safeParse({
      booking_id: 'b1',
      current_stage: 'cancelled',
      state_version: 3,
      caller_role: 'vendor',
      stages: [{ key: 'visit', status: 'cancelled_by_system', at: null }],
      next_action: { key: 'x', purpose: null, disabled_reason: null, change_id: null, secondary: null },
      timeline: [{ id: 'e1', event_key: 'booking_cancelled', at: '2026-12-12T10:00:00Z', meta: 'text' }],
    });
    expect(parsed.success).toBe(true);
  });
});
