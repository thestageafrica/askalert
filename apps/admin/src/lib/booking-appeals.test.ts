import { describe, expect, it } from 'vitest';
import {
  APPEAL_OUTCOME_HELP,
  APPEAL_OUTCOME_LABELS,
  appealKind,
  bookingAppealListSchema,
  buildAppealArgs,
  type BookingAppeal,
} from './booking-appeals';

const a: BookingAppeal = {
  id: 'a1', booking_id: 'b1', by_role: 'vendor', note: 'I was at the address', status: 'open',
  created_at: '2026-12-12T10:00:00Z', decided_on: '2026-12-11T10:00:00Z', closed_reason: 'The vendor did not come to the visit.',
};

describe('booking appeals', () => {
  it('needs a note of at least 10 characters', () => {
    expect(buildAppealArgs(a, 'unchanged', 'short')).toMatchObject({ ok: false });
    expect(buildAppealArgs(a, 'changed', 'Refunded on the visits desk')).toMatchObject({
      ok: true,
      args: { p_appeal_id: 'a1', p_outcome: 'changed' },
    });
  });
  it('calls it an appeal after a decision and a review request before one', () => {
    expect(appealKind(a)).toBe('appeal');
    expect(appealKind({ ...a, decided_on: null })).toBe('review request');
  });
  it('reads the list the database returns', () => {
    expect(bookingAppealListSchema.safeParse([a]).success).toBe(true);
    expect(bookingAppealListSchema.safeParse([{ id: 1 }]).success).toBe(false);
  });
  it('keeps the banned words out of the copy', () => {
    const text = [...Object.values(APPEAL_OUTCOME_LABELS), ...Object.values(APPEAL_OUTCOME_HELP)].join(' ');
    expect(text).not.toMatch(/escrow|held|hold|protected funds|release funds|safekeeping|paystack/i);
  });
});
