import { describe, expect, it } from 'vitest';
import { reconProblem, reconRoute, reconSchema } from './payout-reconciliation';

describe('payout reconciliation', () => {
  it('reads the database answer', () => {
    const parsed = reconSchema.safeParse({
      rows: [{ payout_id: 'p1', reference: 'PAY-1', booking_id: null, stage: 'service_payment', method: 'direct_split', status: 'processing', expected_minor: 1000, settled_minor: 900, difference_minor: -100, state: 'difference', attempts: 0, last_error_code: null, released_at: null }],
      totals: { expected_minor: 1000, settled_minor: 900, differences: 1 },
    });
    expect(parsed.success).toBe(true);
  });

  it('calls a payout split only when the payment really carried a split', () => {
    expect(reconRoute({ split: false, method: 'direct_split', status: 'processing' })).toBe('Paid by AskAlert · by hand');
    expect(reconRoute({ split: false, method: 'direct_split', status: 'pending' })).toBe('Paid by AskAlert · not released yet');
    expect(reconRoute({ split: true, method: 'direct_split', status: 'processing' })).toBe('Split at payment');
  });

  it('turns an error code into words', () => {
    expect(reconProblem(null)).toBeNull();
    expect(reconProblem('no_destination')).toMatch(/confirm their bank account/);
    expect(reconProblem('provider_422')).toBe('The provider refused the transfer.');
  });
});
