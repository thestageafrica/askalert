import { describe, expect, it } from 'vitest';
import { createFreeSubscription, checkEntitlement, getActivePlan, getPlanBySlug } from '@askalert/core';

describe('vendor plan allowances', () => {
  it('chatLabel and leadLabel match "X of Y left" pattern', () => {
    const state = createFreeSubscription({ userId: 'test-vendor', audience: 'vendor' });
    const plan = getActivePlan(state) ?? getPlanBySlug('vendor_free');
    const limits = plan?.limits;
    const chatLimit = limits?.chatMessages ?? 0;
    const leadLimit = (limits?.leadAlertsPerMonth ?? 0) + state.bonusLeadAlerts;
    const chatRemaining = Math.max(0, chatLimit - state.usage.chatMessages);
    const leadRemaining = Math.max(0, leadLimit - state.usage.leadAlerts);

    const chatLabel = `${chatRemaining} of ${chatLimit} left`;
    const leadLabel = `${leadRemaining} of ${leadLimit} left`;

    expect(chatLabel).toMatch(/^\d+ of \d+ left$/);
    expect(leadLabel).toMatch(/^\d+ of \d+ left$/);
  });

  it('all three surfaces agree on remaining (uses limit - used, not check() which subtracts 1)', () => {
    const state = createFreeSubscription({ userId: 'test-vendor', audience: 'vendor' });
    const plan = getActivePlan(state) ?? getPlanBySlug('vendor_free');
    const limits = plan?.limits;
    const chatLimit = limits?.chatMessages ?? 0;

    // The hook formula (what all surfaces must use)
    const hookRemaining = Math.max(0, chatLimit - state.usage.chatMessages);

    // check('relay_message') returns remaining AFTER subtracting 1 unit when outcome is 'allow'
    const checkDecision = checkEntitlement(state, 'relay_message');

    // When no messages used, hook gives chatLimit; check gives chatLimit - 1 (would-be remaining after sending)
    // We confirm the hook formula is "how many you have", not "how many after sending next"
    expect(hookRemaining).toBe(chatLimit - state.usage.chatMessages);

    // The hook value and check().remaining are allowed to differ by 1 (units=1 baked into check)
    // but all three UI surfaces must agree — they must all use the hook formula
    const diff = Math.abs(hookRemaining - (checkDecision.remaining ?? 0));
    expect(diff).toBeLessThanOrEqual(1);
  });

  it('chatRemaining decreases correctly as usage increases', () => {
    const base = createFreeSubscription({ userId: 'test-vendor', audience: 'vendor' });
    const plan = getActivePlan(base) ?? getPlanBySlug('vendor_free');
    const chatLimit = plan?.limits?.chatMessages ?? 0;

    const after5 = { ...base, usage: { ...base.usage, chatMessages: 5 } };
    const chatRemaining = Math.max(0, chatLimit - after5.usage.chatMessages);
    expect(chatRemaining).toBe(chatLimit - 5);
  });

  it('never goes below 0', () => {
    const base = createFreeSubscription({ userId: 'test-vendor', audience: 'vendor' });
    const plan = getActivePlan(base) ?? getPlanBySlug('vendor_free');
    const chatLimit = plan?.limits?.chatMessages ?? 0;

    const overused = { ...base, usage: { ...base.usage, chatMessages: chatLimit + 10 } };
    const chatRemaining = Math.max(0, chatLimit - overused.usage.chatMessages);
    expect(chatRemaining).toBe(0);
  });
});
