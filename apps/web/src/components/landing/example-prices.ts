'use client';

import { usePublicPrices } from '../../lib/app/public-prices';

/** The example budget in the phone pictures, in naira, when the setting cannot be read. */
const EXAMPLE_BUDGET = 150_000;

/** Prices for the pictures: each a share of the example budget set in Admin → Usage costs and limits. */
export function useExamplePrices() {
  const prices = usePublicPrices();
  const budget = prices?.landing_example_minor ? prices.landing_example_minor / 100 : EXAMPLE_BUDGET;
  const share = (part: number, step = 500) => Math.round((budget * part) / 150_000 / step) * step;
  const full = (naira: number) => `₦${naira.toLocaleString('en-NG')}`;
  return {
    budget: full(budget), oceanview: full(share(145_000)), palm: full(share(132_000)), lagos: full(share(128_500)),
    now: full(share(66_888, 1)), later: full(share(44_592, 1)),
  };
}
