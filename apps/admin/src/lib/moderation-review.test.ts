import { describe, expect, it } from 'vitest';
import { falsePositivePct, moderationReviewSchema, readiness, type ModerationReview } from './moderation-review';

const good: Pick<ModerationReview, 'totals' | 'rates' | 'eval_passed_at'> = {
  totals: { days_reviewed: 7, checked: 250, errors: 3, unmarked_flags: 0, missed_last_7_days: 0 },
  rates: [{ category: 'scam', correct: 39, wrong: 1 }],
  eval_passed_at: '2026-12-24T10:00:00Z',
};
const done = (data: typeof good) => readiness(data).filter((i) => i.done).length;

describe('ready to turn the checker on', () => {
  it('needs every line', () => {
    expect(done(good)).toBe(7);
    expect(done({ ...good, eval_passed_at: null })).toBe(6);
    expect(done({ ...good, totals: { ...good.totals, days_reviewed: 6 } })).toBe(6);
    expect(done({ ...good, totals: { ...good.totals, missed_last_7_days: 1 } })).toBe(6);
    expect(done({ ...good, totals: { ...good.totals, unmarked_flags: 2 } })).toBe(6);
  });

  it('one bad category fails the false positive line even when the total is low', () => {
    const rates = [
      { category: 'scam', correct: 300, wrong: 0 },
      { category: 'anger', correct: 8, wrong: 2 },
    ];
    expect(done({ ...good, rates })).toBe(6);
  });

  it('nothing checked is not ready', () => {
    expect(done({ totals: { days_reviewed: 0, checked: 0, errors: 0, unmarked_flags: 0, missed_last_7_days: 0 }, rates: [], eval_passed_at: null })).toBe(1);
  });

  it('works out the rate, and the answer has no field for text', () => {
    expect(falsePositivePct({ correct: 3, wrong: 1 })).toBe(25);
    expect(falsePositivePct({ correct: 0, wrong: 0 })).toBeNull();
    const item = { message_id: 'm', conversation_id: 'c', category: 'scam', score: 0.9, mode: 'shadow', reason_code: null, created_at: 'x', mark: null };
    const parsed = moderationReviewSchema.parse({ mode: 'shadow', daily: [], flagged: [{ ...item, body: 'text' }], totals: good.totals, rates: [], eval_passed_at: null });
    expect(parsed.flagged[0]).not.toHaveProperty('body');
  });
});
