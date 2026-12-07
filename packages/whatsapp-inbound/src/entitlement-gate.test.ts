import { describe, expect, it } from 'vitest';
import { createFreeSubscription, withUsageAt } from '@askalert/core';
import { decideEntitlementGate } from './entitlement-gate';

const config = {
  siteUrl: 'https://www.askalert.com',
  pilotCaptureOverride: false,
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
  });

  it('runs capture for linked buyers when planState is missing', () => {
    const result = decideEntitlementGate({
      config,
      planState: null,
      pilotOverride: false,
      linkOutSentAt: null,
      linkedAccount: true,
    });
    expect(result).toEqual({ action: 'run_capture' });
  });
});
