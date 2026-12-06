import { describe, expect, it } from 'vitest';
import {
  publicBudgetHint,
  stepCounterAmount,
  validateCounterProposal,
} from './policy';
import { DEFAULT_NEGOTIATION_SETTINGS } from './types';
import {
  canTransition,
  isWithinTarget,
  nextNegotiationState,
  shouldStall,
} from './state-machine';
import { buildShortlist } from './shortlist';
import {
  canAutopilotSend,
  detectNegotiationLoop,
  nextAutopilotControlState,
  shouldStopAutopilot,
} from './autopilot';

describe('negotiation policy', () => {
  const settings = {
    ...DEFAULT_NEGOTIATION_SETTINGS,
    ceilingMinor: 60_000_00,
    targetMinor: 50_000_00,
  };

  it('blocks counters above the ceiling', () => {
    const verdict = validateCounterProposal({
      proposal: {
        amountMinor: 65_000_00,
        currency: 'NGN',
        message: 'Can you do ₦65,000?',
        round: 1,
      },
      settings,
      state: 'OPENING',
      lastVendorAmountMinor: 80_000_00,
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.code).toBe('above_ceiling');
  });

  it('allows a counter at or below the ceiling', () => {
    const verdict = validateCounterProposal({
      proposal: {
        amountMinor: 55_000_00,
        currency: 'NGN',
        message: 'Can you meet ₦55,000 for the same scope?',
        round: 1,
      },
      settings,
      state: 'OPENING',
      lastVendorAmountMinor: 80_000_00,
    });
    expect(verdict.ok).toBe(true);
  });

  it('blocks contact-like wording', () => {
    const verdict = validateCounterProposal({
      proposal: {
        amountMinor: 55_000_00,
        currency: 'NGN',
        message: 'Call me on +2348012345678',
        round: 1,
      },
      settings,
      state: 'OPENING',
      lastVendorAmountMinor: 80_000_00,
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.code).toBe('leak');
  });

  it('never puts the ceiling in the public hint', () => {
    const hint = publicBudgetHint(settings);
    expect(hint).toBeTruthy();
    expect(hint).not.toContain('60,000');
  });

  it('steps counters toward the target without exceeding the ceiling', () => {
    const next = stepCounterAmount({
      lastVendorAmountMinor: 80_000_00,
      targetMinor: 50_000_00,
      ceilingMinor: 60_000_00,
      round: 1,
    });
    expect(next).toBeLessThanOrEqual(60_000_00);
    expect(next).toBeLessThan(80_000_00);
  });
});

describe('negotiation state machine', () => {
  it('moves OPENING → COUNTERED → VENDOR_REVISED → AGREED', () => {
    expect(nextNegotiationState('OPENING', 'buyer_counter')).toBe('COUNTERED');
    expect(nextNegotiationState('COUNTERED', 'vendor_revise')).toBe('VENDOR_REVISED');
    expect(nextNegotiationState('VENDOR_REVISED', 'buyer_agree')).toBe('AGREED');
  });

  it('stalls after three silent rounds and blocks further counters', () => {
    expect(shouldStall({ roundsWithoutMovement: 3, vendorRefused: false })).toBe(true);
    expect(canTransition('STALLED', 'buyer_counter')).toBe(false);
    expect(nextNegotiationState('STALLED', 'reopen')).toBe('OPENING');
  });

  it('detects within-target amounts', () => {
    expect(isWithinTarget(49_000_00, 50_000_00)).toBe(true);
    expect(isWithinTarget(51_000_00, 50_000_00)).toBe(false);
  });
});

describe('autopilot control', () => {
  it('only sends while AUTOPILOT_ACTIVE and vendor not taken over', () => {
    expect(canAutopilotSend({ controlState: 'AUTOPILOT_ACTIVE' })).toBe(true);
    expect(
      canAutopilotSend({ controlState: 'AUTOPILOT_ACTIVE', vendorBuyerControlled: true }),
    ).toBe(false);
    expect(canAutopilotSend({ controlState: 'PAUSED' })).toBe(false);
    expect(canAutopilotSend({ controlState: 'BUYER_CONTROLLED' })).toBe(false);
  });

  it('supports pause, take-over-all, and hand-back', () => {
    expect(nextAutopilotControlState('AUTOPILOT_ACTIVE', 'pause')).toBe('PAUSED');
    expect(nextAutopilotControlState('PAUSED', 'resume')).toBe('AUTOPILOT_ACTIVE');
    expect(nextAutopilotControlState('AUTOPILOT_ACTIVE', 'take_over_all')).toBe(
      'BUYER_CONTROLLED',
    );
    expect(nextAutopilotControlState('BUYER_CONTROLLED', 'hand_back')).toBe('AUTOPILOT_ACTIVE');
  });

  it('stops within target, on stall, credits out, and loops', () => {
    expect(
      shouldStopAutopilot({
        lastVendorAmountMinor: 48_000_00,
        targetMinor: 50_000_00,
        roundsWithoutMovement: 0,
        vendorRefused: false,
        openedAtIso: new Date().toISOString(),
        roundHours: 24,
        creditsRemaining: 10,
      }),
    ).toEqual({ stop: true, reason: 'within_target' });

    expect(
      shouldStopAutopilot({
        lastVendorAmountMinor: 70_000_00,
        targetMinor: 50_000_00,
        roundsWithoutMovement: 3,
        vendorRefused: false,
        openedAtIso: new Date().toISOString(),
        roundHours: 24,
        creditsRemaining: 10,
      }),
    ).toEqual({ stop: true, reason: 'no_movement' });

    expect(
      shouldStopAutopilot({
        lastVendorAmountMinor: 70_000_00,
        targetMinor: 50_000_00,
        roundsWithoutMovement: 0,
        vendorRefused: false,
        openedAtIso: new Date().toISOString(),
        roundHours: 24,
        creditsRemaining: 0,
      }),
    ).toEqual({ stop: true, reason: 'credits_out' });

    expect(
      detectNegotiationLoop({
        recentBuyerAmountsMinor: [55_000_00, 55_000_00, 55_000_00],
        recentOutboundBodies: [],
      }),
    ).toBe(true);
  });
});

describe('shortlist', () => {
  it('returns two to three fact-based options', () => {
    const options = buildShortlist({
      settings: {
        ...DEFAULT_NEGOTIATION_SETTINGS,
        ceilingMinor: 100_000_00,
        priorities: ['price', 'rating'],
      },
      offers: [
        {
          id: 'a',
          vendorProfileId: 'v1',
          amountMinor: 70_000_00,
          currency: 'NGN',
          rating: 4.8,
        },
        {
          id: 'b',
          vendorProfileId: 'v2',
          amountMinor: 65_000_00,
          currency: 'NGN',
          rating: 4.2,
          inspectionCreditMinor: 5_000_00,
        },
        {
          id: 'c',
          vendorProfileId: 'v3',
          amountMinor: 90_000_00,
          currency: 'NGN',
          rating: 4.9,
        },
      ],
    });
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options.length).toBeLessThanOrEqual(3);
    expect(options[0]?.breakdown.priceMinor).toBeTypeOf('number');
    expect(options[0]?.reason).toMatch(/₦/);
  });
});
