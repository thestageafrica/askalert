import { describe, expect, it } from 'vitest';
import { editableLimits, toPlanRecords } from './plans-remote';
import { can } from './permissions';
import { canEditPlans } from './roles';

const row = (version: number, price_minor: number) => ({
  plan_id: 'plan_buyer_starter', version, price_minor, period_days: 30, limits: { requestsPerMonth: 6 },
  features: {}, change_note: 'note', created_at: '2026-12-28T00:00:00Z',
});

describe('saved plans', () => {
  it('takes the latest version and shows the price checkout charges', () => {
    const [plan] = toPlanRecords([row(3, 400000), row(2, 300000)], [{ key: 'buyer_starter_price_minor', value: 350000 }]) ?? [];
    expect(plan?.currentVersion).toBe(3);
    expect(plan?.versions.map((v) => v.priceMinor)).toEqual([300000, 350000]);
  });
  it('sends only the limits the page edits', () => {
    expect(editableLimits('buyer', { requestsPerMonth: 6, vendorsPerRequest: 8 })).toEqual({ requestsPerMonth: 6 });
  });
  it('lets only a super admin publish', () => {
    expect(canEditPlans('super_admin')).toBe(true);
    expect(canEditPlans('operations')).toBe(false);
    expect(can('operations', 'admin_publish_plan')).toBe(false);
  });
});
