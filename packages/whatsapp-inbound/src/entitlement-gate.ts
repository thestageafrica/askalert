import {
  checkEntitlement,
  createFreeSubscription,
  type UserPlanState,
} from '@askalert/core';
import type { WhatsAppInboundConfig } from './types';

export type EntitlementGateResult =
  | { action: 'run_capture' }
  | { action: 'link_out'; body: string }
  | { action: 'silent' };

const LINK_OUT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Before capture: users without WhatsApp chat entitlement get one link-out
 * reply per 24 hours. Pilot override or linked paid plan runs capture.
 */
export function decideEntitlementGate(options: {
  config: WhatsAppInboundConfig;
  planState: UserPlanState | null;
  pilotOverride: boolean;
  linkOutSentAt: string | null;
  now?: Date;
}): EntitlementGateResult {
  const now = options.now ?? new Date();

  if (options.pilotOverride || options.config.pilotCaptureOverride) {
    return { action: 'run_capture' };
  }

  if (options.planState) {
    const decision = checkEntitlement(options.planState, 'send_whatsapp', { now });
    if (decision.outcome === 'allow' || decision.outcome === 'warn_at_80') {
      return { action: 'run_capture' };
    }
  }

  const last = options.linkOutSentAt ? Date.parse(options.linkOutSentAt) : NaN;
  if (Number.isFinite(last) && now.getTime() - last < LINK_OUT_COOLDOWN_MS) {
    return { action: 'silent' };
  }

  const site = options.config.siteUrl.replace(/\/$/, '');
  return {
    action: 'link_out',
    body: `Thanks for messaging AskAlert. Sign in to continue on WhatsApp: ${site}/app`,
  };
}

export function freePlanState(now = new Date()): UserPlanState {
  return createFreeSubscription({ userId: 'wa-guest', audience: 'buyer', now });
}
