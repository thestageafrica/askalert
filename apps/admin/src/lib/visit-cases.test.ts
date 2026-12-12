import { describe, expect, it } from 'vitest';
import { buildCaseArgs, eventLabel, outcomeExplainer, visitCaseListSchema, type VisitCase } from './visit-cases';

const c: VisitCase = {
  id: 'c1', booking_id: 'b1', status: 'open', reason: 'vendor_absent', opened_at: '2026-12-11T10:00:00Z', hours_open: 26,
  stage: 'visit', timeline: [],
  recommendation: {
    outcome: 'refund_full', clear: true, summary: 'Recommended', fee_minor: 2_500_000, refunded_minor: 0, left_minor: 2_500_000,
    checks: [{ key: 'fee_paid', label: 'The inspection fee was paid', ok: true }],
  },
};

describe('visit case decision form', () => {
  it('needs a note of at least 10 characters', () => {
    expect(buildCaseArgs(c, 'refund_full', '', 'short', false)).toMatchObject({ ok: false });
    expect(buildCaseArgs(c, 'refund_full', '', 'Phoned both sides', false)).toMatchObject({ ok: true });
  });
  it('turns naira into kobo for a part refund and refuses more than is left', () => {
    expect(buildCaseArgs(c, 'refund_partial', '10000', 'Vendor was very late', false)).toMatchObject({ ok: true, args: { p_amount_minor: 1_000_000 } });
    expect(buildCaseArgs(c, 'refund_partial', '30000', 'Vendor was very late', false)).toMatchObject({ ok: false });
    expect(buildCaseArgs(c, 'refund_partial', '', 'Vendor was very late', false)).toMatchObject({ ok: false });
  });
  it('sends a strike only with a refund', () => {
    expect(buildCaseArgs(c, 'refund_full', '', 'Phoned both sides', true)).toMatchObject({ args: { p_add_strike: true } });
    expect(buildCaseArgs(c, 'pay_vendor', '', 'Phoned both sides', true)).toMatchObject({ args: { p_add_strike: false } });
  });
  it('explains each outcome without the banned words', () => {
    for (const o of ['refund_full', 'refund_partial', 'pay_vendor', 'dismiss'] as const) {
      expect(outcomeExplainer(o, c)).not.toMatch(/escrow|held|hold|protected funds|release funds|safekeeping/i);
    }
  });
  it('reads the list and names events', () => {
    expect(visitCaseListSchema.parse([c])[0]?.id).toBe('c1');
    expect(eventLabel('buyer_ready')).toBe('Buyer said they were ready');
    expect(eventLabel('some_new_event')).toBe('some new event');
  });
});
