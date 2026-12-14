import { describe, expect, it } from 'vitest';
import { canReply, optionLabel, supportError, type SupportOption } from './support-remote';

const option: SupportOption = {
  request_id: 'r1',
  ref: 'ASK-AB12',
  title: 'AC not cooling',
  service_name: 'AC repair',
  created_at: '2026-12-01T00:00:00Z',
  booked: false,
};

describe('dispute and support helpers', () => {
  it('labels a dropdown entry by what it is', () => {
    expect(optionLabel(option, 'buyer')).toBe('Request · ASK-AB12 · AC not cooling');
    expect(optionLabel(option, 'vendor')).toBe('Lead · ASK-AB12 · AC not cooling');
    expect(optionLabel({ ...option, booked: true, ref: null, title: null }, 'vendor')).toBe('Booking · AC repair');
  });

  it('stops replies on a decided dispute but lets a resolved support message be answered', () => {
    expect(canReply({ kind: 'claim', status: 'under_review' })).toBe(true);
    expect(canReply({ kind: 'claim', status: 'resolved' })).toBe(false);
    expect(canReply({ kind: 'ticket', status: 'resolved' })).toBe(true);
    expect(canReply({ kind: 'ticket', status: 'closed' })).toBe(false);
  });

  it('turns database codes into plain words', () => {
    expect(supportError('new row: already_open')).toMatch(/already an open dispute/);
    expect(supportError('something else')).toBe('That did not go through. Please try again.');
  });
});
