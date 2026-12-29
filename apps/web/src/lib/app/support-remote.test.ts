import { describe, expect, it } from 'vitest';
import { canReopen, canReply, moneyLabel, optionLabel, supportError, type SupportOption } from './support-remote';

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

  it('stops replies on a finished case; a finished support message can be opened again for a while', () => {
    expect(canReply({ kind: 'claim', status: 'under_review' })).toBe(true);
    expect(canReply({ kind: 'claim', status: 'resolved' })).toBe(false);
    expect(canReply({ kind: 'ticket', status: 'resolved', reopen_until: '2026-12-20T00:00:00Z' })).toBe(false);
    const now = Date.parse('2026-12-15T00:00:00Z');
    expect(canReopen({ kind: 'ticket', status: 'resolved', reopen_until: '2026-12-20T00:00:00Z' }, now)).toBe(true);
    expect(canReopen({ kind: 'ticket', status: 'closed', reopen_until: '2026-12-10T00:00:00Z' }, now)).toBe(false);
    expect(canReopen({ kind: 'ticket', status: 'open', reopen_until: null }, now)).toBe(false);
    expect(canReply({ kind: 'ticket', status: 'closed' })).toBe(false);
  });

  it('names a payment with its amount and day', () => {
    expect(moneyLabel({ kind: 'payout', id: 'p', purpose: 'payout', status: 'paid', amount_minor: 1800000, at: '2027-01-04T10:00:00Z' })).toBe('Payout to you · ₦18,000 · 4 Jan');
    expect(moneyLabel({ kind: 'payment', id: 'p', purpose: 'service_payment', status: 'paid', amount_minor: 1800050, at: '2027-01-04T10:00:00Z' })).toMatch(/^Job payment · ₦18,000.50/);
  });

  it('turns database codes into plain words', () => {
    expect(supportError('new row: already_open')).toMatch(/already an open dispute/);
    expect(supportError('something else')).toBe('That did not go through. Please try again.');
  });
});
