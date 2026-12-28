import { describe, expect, it } from 'vitest';
import { toPlanRecords } from './plans-remote';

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
});
