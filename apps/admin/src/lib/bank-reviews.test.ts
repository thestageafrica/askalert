import { describe, expect, it } from 'vitest';
import { bankReviewListSchema, reasonError } from './bank-reviews';

describe('bank reviews', () => {
  it('asks for a real reason', () => {
    expect(reasonError('ok')).not.toBeNull();
    expect(reasonError('  too short ')).not.toBeNull();
    expect(reasonError('Shown the CAC paper')).toBeNull();
  });
  it('reads a list row', () => {
    const rows = bankReviewListSchema.parse([
      { id: 'a', status: 'pending_review', bank_name: 'Bank', last4: '0031', account_name: 'X Y', created_at: 'now', has_account: false },
    ]);
    expect(rows[0]?.last4).toBe('0031');
  });
});
