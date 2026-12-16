import { describe, expect, it } from 'vitest';
import { buildDecisionArgs, decisionExplainer, disputeErrorText, nairaToKobo, type DisputeRow } from './booking-disputes';

const row: DisputeRow = {
  id: 'c1', booking_id: 'b1', status: 'open', opened_by_role: 'buyer', stage_before: 'service',
  summary: 'The work was not finished', created_at: '2026-12-11T10:00:00Z',
  paid_minor: 4_500_000, refunded_minor: 500_000, frozen_payout_minor: 4_000_000,
};

describe('dispute decision form', () => {
  it('needs a reason of at least 10 characters', () => {
    expect(buildDecisionArgs('c1', 'release_to_vendor', '', 'short', row)).toMatchObject({ ok: false });
    expect(buildDecisionArgs('c1', 'release_to_vendor', '', 'The work was done', row)).toMatchObject({ ok: true });
  });
  it('turns naira into kobo for a part refund and refuses more than is left', () => {
    const ok = buildDecisionArgs('c1', 'refund_partial', '20000', 'Half the work was missing', row);
    expect(ok).toMatchObject({ ok: true, args: { p_amount_minor: 2_000_000 } });
    expect(buildDecisionArgs('c1', 'refund_partial', '50000', 'Half the work was missing', row)).toMatchObject({ ok: false });
    expect(buildDecisionArgs('c1', 'refund_partial', '', 'Half the work was missing', row)).toMatchObject({ ok: false });
  });
  it('sends no amount for a full refund or a release', () => {
    expect(buildDecisionArgs('c1', 'refund_full', '999', 'The job was not done', row)).toMatchObject({ args: { p_amount_minor: null } });
  });
  it('explains each decision without the banned words', () => {
    for (const d of ['refund_full', 'refund_partial', 'release_to_vendor'] as const) {
      expect(decisionExplainer(d, row)).not.toMatch(/escrow|held|hold|protected funds|release funds|safekeeping/i);
    }
  });
});


describe('disputeErrorText', () => {
  it('explains each database refusal in plain words', () => {
    expect(disputeErrorText('already_decided')).toMatch(/already decided/);
    expect(disputeErrorText('nothing_to_refund')).toMatch(/Release to the vendor/);
    expect(disputeErrorText('use_booking_issues')).toMatch(/live booking/);
    expect(disputeErrorText('refund_booking_payment failed')).toMatch(/refund could not be started/);
  });
  it('shows an unknown plain code but never raw sentences', () => {
    expect(disputeErrorText('weird_code')).toContain('weird_code');
    expect(disputeErrorText('Something with a phone 0801')).toBe('Could not save the decision. Try again.');
  });
});

describe('nairaToKobo', () => {
  it('converts to integer kobo', () => {
    expect(nairaToKobo('1500.50')).toBe(150050);
    expect(nairaToKobo('0')).toBeNull();
    expect(nairaToKobo('abc')).toBeNull();
  });
});
