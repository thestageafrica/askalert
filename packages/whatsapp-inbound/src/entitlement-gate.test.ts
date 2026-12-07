import { describe, expect, it } from 'vitest';
import { createFreeSubscription, withUsageAt } from '@askalert/core';
import { decideEntitlementGate } from './entitlement-gate';

const config = {
  siteUrl: 'https://www.askalert.com',
  pilotCaptureOverride: false,
} as never;

const pilotConfig = {
  siteUrl: 'https://www.askalert.com',
  pilotCaptureOverride: true,
} as never;

describe('decideEntitlementGate', () => {
  it('runs capture for linked Free buyers with request quota left', () => {
    const planState = createFreeSubscription({ userId: 'u1', audience: 'buyer' });
    const result = decideEntitlementGate({
      config,
      planState,
      pilotOverride: false,
      linkOutSentAt: null,
      linkedAccount: true,
    });
    expect(result).toEqual({ action: 'run_capture' });
  });

  it('link-outs linked Free buyers who used request quota', () => {
    const planState = withUsageAt(
      createFreeSubscription({ userId: 'u1', audience: 'buyer' }),
      { requests: 2 },
    );
    const result = decideEntitlementGate({
      config,
      planState,
      pilotOverride: false,
      linkOutSentAt: null,
      linkedAccount: true,
    });
    expect(result.action).toBe('link_out');
    if (result.action === 'link_out') {
      expect(result.body).toMatch(/used your Free plan requests/i);
      expect(result.body).toMatch(/upgrade/i);
    }
  });

  it('does not let pilot override skip exhausted Free quota', () => {
    const planState = withUsageAt(
      createFreeSubscription({ userId: 'u1', audience: 'buyer' }),
      { requests: 2 },
    );
    const result = decideEntitlementGate({
      config: pilotConfig,
      planState,
      pilotOverride: true,
      linkOutSentAt: null,
      linkedAccount: true,
    });
    expect(result.action).toBe('link_out');
  });

  it('link-outs linked buyers when planState is missing (fail closed)', () => {
    const result = decideEntitlementGate({
      config,
      planState: null,
      pilotOverride: false,
      linkOutSentAt: null,
      linkedAccount: true,
    });
    expect(result.action).toBe('link_out');
  });

  it('runs capture for guests with free WhatsApp allowance left', () => {
    const result = decideEntitlementGate({
      config,
      planState: null,
      pilotOverride: false,
      linkOutSentAt: null,
      linkedAccount: false,
      freeRequestsUsed: 0,
      newUserFreeRequests: 1,
    });
    expect(result).toEqual({ action: 'run_capture', usesFreeAllowance: true });
  });

  it('link-outs guests when free WhatsApp allowance is exhausted', () => {
    const result = decideEntitlementGate({
      config,
      planState: null,
      pilotOverride: false,
      linkOutSentAt: null,
      linkedAccount: false,
      freeRequestsUsed: 1,
      newUserFreeRequests: 1,
    });
    expect(result.action).toBe('link_out');
  });

  it('allows guest capture under pilot when no free allowance is configured', () => {
    const result = decideEntitlementGate({
      config: pilotConfig,
      planState: null,
      pilotOverride: true,
      linkOutSentAt: null,
      linkedAccount: false,
    });
    expect(result).toEqual({ action: 'run_capture' });
  });
});
