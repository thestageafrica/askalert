import { describe, expect, it } from 'vitest';
import { recruiterSchema, rewardWords } from './recruiter';

const reward = { ref: 'RW-1', status: 'waiting' as const, wait: null, gross_minor: 0, tax_minor: 0, net_minor: 0, at: '2027-01-01T00:00:00Z', why: null };

describe('the recruiter page', () => {
  it('reads a closed programme and an open one', () => {
    expect(recruiterSchema.parse({ state: 'closed' }).state).toBe('closed');
    const open = { state: 'open', terms: null, code: 'ABCDEFGHJK', bank_ready: false, reward_minor: 1, month_cap_minor: 2, tax_percent: 0, amounts: [], signed_up: 1, approved: 0, rewards: [reward] };
    expect(recruiterSchema.parse(open).state).toBe('open');
  });
  it('says what each reward waits for', () => {
    expect(rewardWords(reward)).toBe('Waiting for a first paid job');
    expect(rewardWords({ ...reward, wait: 'month_cap' })).toContain('limit');
    expect(rewardWords({ ...reward, status: 'cancelled', why: 'refund' })).toContain('refunded');
  });
});
