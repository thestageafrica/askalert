import { describe, expect, it } from 'vitest';
import { listPlans } from '@askalert/core';
import { withPrices } from './public-prices';
import { planFeatureLines } from '../plan-marketing';

const prices = { buyer_extra_request_minor: 20000, buyer_free_requests: 3, buyer_starter_requests: 9, buyer_starter_price_minor: 400000 };

describe('public prices', () => {
  it('replace the catalogue figures for buyer plans only', () => {
    const plans = listPlans();
    const starter = withPrices(plans.find((p) => p.slug === 'buyer_starter')!, prices);
    expect([starter.priceMinor, starter.limits.requestsPerMonth]).toEqual([400000, 9]);
    const vendor = plans.find((p) => p.slug === 'vendor_free')!;
    expect(withPrices(vendor, prices)).toEqual(vendor);
  });
  it('says what an extra request costs', () => {
    const free = withPrices(listPlans().find((p) => p.slug === 'buyer_free')!, prices);
    expect(planFeatureLines(free, { extraRequestMinor: 20000 }).join(' ')).toMatch(/200.* for each extra request/);
  });
});
