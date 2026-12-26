import { describe, expect, it } from 'vitest';
import {
  settlementLines,
  settlementSentence,
  settlementTitle,
  settlementsSchema,
  vendorLine,
  type SettlementRow,
  type VendorPayout,
} from './payout-reconciliation';

const payout = (patch: Partial<VendorPayout> = {}): VendorPayout => ({
  payout_id: 'p1', amount_minor: 4_950_000, status: 'pending', method: null, paid_at: null, split: false, waiting_settlement: false, ...patch,
});
const row = (patch: Partial<SettlementRow> = {}): SettlementRow => ({
  payment_id: 'pay1', payout_id: 'p1', split: false, by_hand: false, purpose: 'change_order', paid_at: '2026-12-20T10:00:00Z',
  short_ref: 'AB12CD34', buyer_paid_minor: 5_663_100, fee_minor: 163_100, cost_minor: 79_284, expected_minor: 5_583_816,
  settled_minor: null, difference_minor: null, state: 'open', payouts: [payout()], ...patch,
});

describe('provider settlements card', () => {
  it('reads the database answer', () => {
    const answer = { rows: [row()], totals: { expected_minor: 5_583_816, settled_minor: 0, differences: 0 }, settle_after_days: 3 };
    expect(settlementsSchema.safeParse(answer).success).toBe(true);
  });

  it('is titled by purpose, date and short reference, and shows Flutterwave’s money', () => {
    expect(settlementTitle(row())).toMatch(/^Extra work · 20 Dec 2026 · ref AB12CD34$/);
    expect(settlementLines(row()).map(([label, value]) => `${label}: ${value.replace(/\s/g, '')}`)).toEqual([
      'Buyer paid: ₦56,631',
      'Payment processing fee collected: ₦1,631',
      'Flutterwave cost: ₦793',
      'Flutterwave owes AskAlert (Expected): ₦55,838',
      'Settled: Notyet',
      'Difference: -',
    ]);
    const second = row({ buyer_paid_minor: 22_644_400, cost_minor: 317_022, expected_minor: 22_327_378 });
    expect(settlementLines(second)[3]?.[1]).toMatch(/223,274/);
  });

  it('says one thing about Flutterwave’s money in each of the four states', () => {
    expect(settlementSentence(row({ state: 'matched', settled_minor: 5_583_816 }), 3)).toBe('Matched: Flutterwave settled the expected amount.');
    expect(settlementSentence(row(), 3)).toMatch(/^Waiting: Flutterwave has not settled this payment yet \(due by 23 Dec 2026\)\.$/);
    expect(settlementSentence(row({ by_hand: true }), 3)).toMatch(/^Waiting: .*optional/);
    expect(settlementSentence(row({ state: 'unsettled' }), 3)).toMatch(/^Not settled yet: .*23 Dec 2026/);
    expect(settlementSentence(row({ state: 'difference', settled_minor: 5_000_000 }), 3)).toMatch(/^Different amount: .*50,000.*55,838/);
    for (const state of ['matched', 'open', 'unsettled', 'difference'] as const) {
      expect(settlementSentence(row({ state }), 3)).not.toMatch(/vendor/i);
    }
  });

  it('gives each vendor state its own line', () => {
    const paid = { status: 'paid', paid_at: '2026-12-21T10:00:00Z' };
    expect(vendorLine(payout({ ...paid, method: 'manual' }))).toMatch(/^Vendor share ₦\s?49,500: paid by hand on 21 Dec 2026$/);
    expect(vendorLine(payout({ ...paid, method: 'automatic' }))).toMatch(/: paid by transfer on 21 Dec 2026$/);
    expect(vendorLine(payout())).toMatch(/: not released yet$/);
    expect(vendorLine(payout({ waiting_settlement: true }))).toMatch(/: waiting for settlement$/);
    expect(vendorLine(payout({ status: 'processing' }))).toMatch(/: released, not paid yet$/);
  });
});
