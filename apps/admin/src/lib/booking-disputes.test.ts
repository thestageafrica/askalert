import { describe, expect, it } from 'vitest';
import { DISPUTE_OUTCOMES, buildDecisionArgs, decisionExplainer, disputeClocks, disputeErrorText, disputeRowSchema, historyLine, nairaToKobo } from './booking-disputes';

const row = disputeRowSchema.parse({
  id: 'c1', booking_id: 'b1', status: 'open', opened_by_role: 'buyer', stage_before: 'service',
  summary: 'The work was not finished', created_at: '2026-12-11T10:00:00Z',
  paid_minor: 4_500_000, refunded_minor: 500_000, left_minor: 4_000_000, frozen_payout_minor: 4_000_000,
  first_reply_by: '2026-12-12T10:00:00Z', respond_by: '2026-12-13T10:00:00Z', evidence_until: '2026-12-16T10:00:00Z', escalate_by: '2026-12-14T10:00:00Z',
});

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
  it('a split leaves something for the vendor, and a redo needs a date in Lagos time', () => {
    expect(buildDecisionArgs('c1', 'split', '40000', 'Both sides share the blame', row)).toMatchObject({ ok: false });
    expect(buildDecisionArgs('c1', 'split', '10000', 'Both sides share the blame', row)).toMatchObject({ ok: true, args: { p_amount_minor: 1_000_000 } });
    expect(buildDecisionArgs('c1', 'redo', '', 'The leak came back', row)).toMatchObject({ ok: false });
    expect(buildDecisionArgs('c1', 'redo', '', 'The leak came back', row, '2027-01-05T09:00')).toMatchObject({ args: { p_redo_at: '2027-01-05T08:00:00.000Z' } });
  });
  it('says what happens to the processing fee, by the rule saved on the payments', () => {
    expect(decisionExplainer('refund_full', { ...row, processing_fee_minor: 20_000, processing_fee_back_minor: 0 })).toMatch(/200\.00 processing fee is not included/);
    expect(decisionExplainer('refund_partial', { ...row, processing_fee_minor: 20_000, processing_fee_back_minor: 20_000 })).toMatch(/same share \(.*200\.00 on a full refund\)/);
    expect(decisionExplainer('refund_full', row)).not.toMatch(/processing fee/);
  });
  it('explains each decision without the banned words', () => {
    for (const d of DISPUTE_OUTCOMES) {
      expect(decisionExplainer(d, row)).not.toMatch(/escrow|\bheld\b|\bhold\b|protected funds|release funds|safekeeping/i);
    }
  });
});


describe('disputeErrorText', () => {
  it('explains each database refusal in plain words', () => {
    expect(disputeErrorText('already_decided')).toMatch(/already decided/);
    expect(disputeErrorText('nothing_to_refund')).toMatch(/Choose another outcome/);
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

describe('time limits and history', () => {
  it('lists what is still running, soonest first, and marks what is late', () => {
    const clocks = disputeClocks(row, Date.parse('2026-12-12T12:00:00Z'));
    expect(clocks.map((c) => c.label)).toEqual(['First staff reply', 'Answer from the vendor', 'Goes to a super admin', 'Notes and photos until']);
    expect(clocks.map((c) => c.late)).toEqual([true, false, false, false]);
    expect(disputeClocks({ ...row, responded_at: '2026-12-12T00:00:00Z' }).some((c) => c.label.startsWith('Answer'))).toBe(false);
  });
  it('writes each step in words', () => {
    expect(historyLine({ action: 'booking_dispute_decided', decision: 'split' })).toBe('Decided: Split and end the job');
    expect(historyLine({ action: 'booking_dispute_reopened', decision: 'refund_partial' })).toBe('Opened again: was Refund part');
  });
});
