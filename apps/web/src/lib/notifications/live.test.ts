import { describe, expect, it } from 'vitest';
import { firstNew } from './live';
import { noticeKind } from './kinds';
import { mayPlay } from './sound';

describe('new notices', () => {
  it('sounds for a new unread notice, and never for the first list or one already read', () => {
    const items = [{ id: 'c' }, { id: 'b', readAt: 'x' }, { id: 'a' }];
    expect(firstNew(null, items)).toBeNull();
    expect(firstNew(new Set(['a']), items)).toBe('c');
    expect(firstNew(new Set(['a', 'c']), items)).toBeNull();
  });
  it('plays one notice once across tabs, with a gap between two', () => {
    expect(mayPlay(null, 'a', 5000)).toBe(true);
    expect(mayPlay('a|1000', 'a', 60_000)).toBe(false);
    expect(mayPlay('a|1000', 'b', 2000)).toBe(false);
    expect(mayPlay('a|1000', 'b', 3000)).toBe(true);
  });
  it('sorts notices into kinds a person knows', () => {
    expect(['payment.receipt', 'payout.paid', 'booking_paid', 'visit_time_set', 'buyer_ready', 'quote_reopened', 'review_received', 'work_photo.refused', 'support_case_reply', 'plan.notice', 'something_new'].map(noticeKind))
      .toEqual(['money', 'money', 'booking', 'booking', 'quote', 'quote', 'rating', 'photo', 'support', 'plan', 'other']);
  });
});
