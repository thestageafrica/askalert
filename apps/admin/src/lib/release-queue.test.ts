import { describe, expect, it } from 'vitest';
import { STATE_LABELS, accountLabel, ledgerBalanced, type QueueRow } from './release-queue';

const base: QueueRow = {
  id: 'p1', amount_minor: 100, status: 'pending', frozen: false, state: 'ready',
  gross_minor: 100, payout_fee_minor: 0, net_minor: 100, fee_estimated: false, carried_in_minor: 0,
  below_minimum: false, sent_with_another: false,
  ledger: [
    { account: 'booking_funds', debit_minor: 1000, credit_minor: 0 },
    { account: 'vendor_payable', debit_minor: 0, credit_minor: 900 },
    { account: 'platform_commission', debit_minor: 0, credit_minor: 100 },
  ],
};

describe('release queue', () => {
  it('knows when the ledger lines balance', () => {
    expect(ledgerBalanced(base)).toBe(true);
    expect(ledgerBalanced({ ...base, ledger: [{ account: 'booking_funds', debit_minor: 1000, credit_minor: 0 }] })).toBe(false);
    expect(ledgerBalanced({ ...base, ledger: [] })).toBe(false);
  });
  it('uses plain words for accounts and states', () => {
    expect(accountLabel('vendor_payable')).toBe('Vendor share');
    expect(accountLabel('something_new')).toBe('something new');
    for (const label of Object.values(STATE_LABELS)) expect(label).not.toMatch(/escrow|\bheld?\b|protected funds|safekeeping/i);
  });
});
