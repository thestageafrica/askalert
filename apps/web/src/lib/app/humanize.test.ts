import { describe, expect, it } from 'vitest';
import { humanize } from './humanize';

describe('humanize', () => {
  it('turns stored values into words', () => {
    expect(humanize('SEARCHING')).toBe('Finding vendors');
    expect(humanize('awaiting_payment')).toBe('Waiting for payment');
    expect(humanize('inspection_offer')).toBe('Inspection');
    expect(humanize('some_new_state')).toBe('Some new state');
    expect(humanize(null)).toBe('');
  });
  it('never leaves an underscore or a shouting code', () => {
    for (const v of ['DIRECT_SPLIT', 'AWAITING_USER', 'job_balance', 'refund_on_its_way']) {
      expect(humanize(v)).not.toMatch(/_|^[A-Z]+$/);
    }
  });
});
