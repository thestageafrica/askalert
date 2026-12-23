import { describe, expect, it } from 'vitest';
import { stepCounterAmount } from './policy';

describe('no counter is derived from the ceiling', () => {
  const quote = 10_000_000;

  it('gives the same counter whatever the ceiling, or none when it comes within the margin', () => {
    const open = stepCounterAmount({ lastVendorAmountMinor: quote, targetMinor: null, ceilingMinor: null, round: 1 });
    for (const ceilingMinor of [20_000_000, 12_000_000, 11_000_000]) {
      expect(stepCounterAmount({ lastVendorAmountMinor: quote, targetMinor: null, ceilingMinor, round: 1 })).toBe(open);
    }
    for (const ceilingMinor of [9_700_000, 9_000_000, 5_000_000]) {
      const got = stepCounterAmount({ lastVendorAmountMinor: quote, targetMinor: null, ceilingMinor, round: 1 });
      expect(got === null || ceilingMinor - got >= Math.max(100_000, ceilingMinor * 0.02), `${got} against ${ceilingMinor}`).toBe(true);
    }
    expect(stepCounterAmount({ lastVendorAmountMinor: quote, targetMinor: null, ceilingMinor: 9_000_000, round: 1 })).toBeNull();
  });
});
