import { describe, expect, it } from 'vitest';
import { allowanceMeters, canRenew, countdownLabel, daysToEnd, featureValue, planPurpose, statusBadge, termPrice, termProgress, type PlanHub } from './plan-hub';

const now = new Date('2026-12-10T23:30:00Z'); // 11 December in Lagos

const current = (over: Partial<PlanHub['current']> = {}): PlanHub['current'] => ({
  plan_id: 'plan_buyer_starter', name: 'Starter', rank: 1, free: false, purchased_at: null, starts_at: '2026-12-01T10:00:00Z',
  ends_at: '2027-01-01T10:00:00Z', term_months: 1, in_grace: false, paid_until: null, ...over,
});

describe('dates', () => {
  it('counts calendar days in Lagos', () => {
    expect(daysToEnd('2026-12-11T08:00:00Z', now)).toBe(0);
    expect(daysToEnd('2027-01-01T10:00:00Z', now)).toBe(21);
    expect(daysToEnd('2026-12-09T08:00:00Z', now)).toBe(-2);
  });
  it('labels the countdown', () => {
    expect(countdownLabel(null, now)).toBe('No end date set');
    expect(countdownLabel('2027-01-01T10:00:00Z', now)).toBe('21 days left');
    expect(countdownLabel('2026-12-12T10:00:00Z', now)).toBe('1 day left');
    expect(countdownLabel('2026-12-11T10:00:00Z', now)).toBe('Ends today');
    expect(countdownLabel('2026-12-01T10:00:00Z', now)).toBe('Ended');
  });
  it('measures how much of the term has gone', () => {
    expect(termProgress('2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z', new Date('2026-12-16T00:00:00Z'))).toBe(50);
    expect(termProgress('2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z', new Date('2027-02-01T00:00:00Z'))).toBe(100);
  });
});

describe('what the card offers', () => {
  const hub = (over: Partial<PlanHub['current']> = {}, rest: Partial<Pick<PlanHub, 'ended' | 'waiting'>> = {}) =>
    ({ current: current(over), ended: null, waiting: [], renew_window_days: 7, ...rest });
  it('offers Renew only near the end or after it', () => {
    expect(canRenew(hub(), now)).toBe(false);
    expect(canRenew(hub({ ends_at: '2026-12-18T10:00:00Z' }), now)).toBe(true);
    expect(canRenew(hub({ ends_at: '2026-12-19T10:00:00Z' }), now)).toBe(false);
    expect(canRenew(hub({ ends_at: null }), now)).toBe(false);
    expect(canRenew(hub({ free: true }), now)).toBe(false);
    expect(canRenew(hub({ free: true }, { ended: { plan_id: 'plan_buyer_starter', name: 'Starter', ended_at: '2026-12-01T00:00:00Z' } }), now)).toBe(true);
    expect(canRenew(hub({ ends_at: '2026-12-12T10:00:00Z' }, { waiting: [{ name: 'Starter', starts_at: 'a', ends_at: 'b' }] }), now)).toBe(false);
  });
  it('names the status', () => {
    expect(statusBadge(hub())).toBe('Active');
    expect(statusBadge(hub({ in_grace: true }))).toBe('Grace period');
    expect(statusBadge(hub({ free: true }))).toBe('Free');
  });
});

describe('prices and allowances', () => {
  it('rounds a discounted term to whole naira', () => {
    expect(termPrice(300_000, 3, 10)).toBe(810_000);
    expect(termPrice(333_300, 2, 5)).toBe(633_300);
  });
  it('keeps the original payment purposes', () => {
    expect([planPurpose('plan_buyer_starter'), planPurpose('plan_vendor_pro'), planPurpose('plan_buyer_family')]).toEqual(['buyer_starter', 'vendor_pro', 'plan']);
  });
  it('reads allowance values and meters', () => {
    expect([featureValue(true), featureValue(100_000), featureValue(6), featureValue(undefined)]).toEqual(['Yes', 'Unlimited', '6', '—']);
    expect(allowanceMeters({ mode: 'vendor', usage: { leadAlerts: 4 }, limits: { leadAlertsPerMonth: 20 }, bonus_lead_alerts: 2 })).toEqual([{ label: 'Lead alerts', used: 4, limit: 22 }]);
  });
});
