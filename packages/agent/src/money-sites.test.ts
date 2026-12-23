import { describe, expect, it } from 'vitest';
import { draftAutopilotCounter } from './autopilot';
import { amountsMentioned, redactMoney } from './claude/guard';
import { draftAssistReply } from './suggestions';
import { parseVendorQuote } from './tool-handlers';

const nearCeiling = (amountMinor: number | null, ceilingMinor: number) =>
  amountMinor !== null && ceilingMinor - amountMinor < Math.max(100_000, ceilingMinor * 0.02);

describe('TypeScript drafts never come from the ceiling', () => {
  it('Assist and Autopilot send no number near the ceiling', () => {
    const assist = draftAssistReply({ vendorMessage: 'It is 100,000', ceilingMinor: 9_000_000 });
    expect(nearCeiling(assist.amountMinor, 9_000_000), `${assist.amountMinor}`).toBe(false);
    const auto = draftAutopilotCounter({
      lastVendorAmountMinor: 10_000_000,
      settings: { ceilingMinor: 9_000_000, targetMinor: null } as never,
      round: 1,
    });
    expect(nearCeiling(auto.amountMinor, 9_000_000), `${auto.amountMinor}`).toBe(false);
    expect(auto.draftBody).not.toMatch(/\d/);
  });
});

describe('every TypeScript reader uses the one reader', () => {
  it('does not join digits, reads word forms, and asks when there are two amounts', () => {
    expect(parseVendorQuote('I can do 45 thousand').amountMinor).toBe(4_500_000);
    expect(parseVendorQuote('On 2026-12-20 it is N45,000').amountMinor).toBe(4_500_000);
    expect(parseVendorQuote('45k or 60k').amountMinor).toBeNull();
    expect(draftAssistReply({ vendorMessage: 'Either 45k or 60k', ceilingMinor: null }).amountMinor).toBeNull();
    expect(amountsMentioned('ninety thousand is my limit')).toContain(90_000);
    expect(redactMoney('I can pay ninety thousand')).not.toMatch(/ninety|thousand/i);
  });
});
