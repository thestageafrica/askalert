import {
  checkEntitlement,
  createFreeSubscription,
  type UserPlanState,
} from '@askalert/core';
import type { WhatsAppInboundConfig } from './types';

export type EntitlementGateResult =
  | { action: 'run_capture'; usesFreeAllowance?: boolean }
  | { action: 'link_out'; body: string }
  | { action: 'silent' };

const LINK_OUT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Before capture: users without WhatsApp chat entitlement get one link-out
 * reply per 24 hours. Pilot override, linked paid plan, or remaining new-user
 * free allowance / referral credits runs capture.
 */
function linkOutBody(options: {
  config: WhatsAppInboundConfig;
  linkOutBodyTemplate?: string;
  linkedAccount?: boolean;
}): string {
  const site = options.config.siteUrl.replace(/\/$/, '');
  if (options.linkedAccount) {
    return `You've used your Free plan requests for this month. Open AskAlert to upgrade or track open asks: ${site}/app/requests/`;
  }
  if (options.linkOutBodyTemplate) {
    return options.linkOutBodyTemplate.replace(/\{\{site_url\}\}/g, site);
  }
  return `Thanks for messaging AskAlert. Sign in to continue on WhatsApp: ${site}/app`;
}

export function decideEntitlementGate(options: {
  config: WhatsAppInboundConfig;
  planState: UserPlanState | null;
  pilotOverride: boolean;
  linkOutSentAt: string | null;
  freeRequestsUsed?: number;
  newUserFreeRequests?: number;
  referralCredits?: number;
  linkOutBodyTemplate?: string;
  /** Linked accounts use plan limits; guest free WhatsApp allowance does not apply. */
  linkedAccount?: boolean;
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
    // Prompt 78: free WhatsApp allowance is for new numbers, not linked accounts.
    if (options.linkedAccount) {
      const last = options.linkOutSentAt ? Date.parse(options.linkOutSentAt) : NaN;
      if (Number.isFinite(last) && now.getTime() - last < LINK_OUT_COOLDOWN_MS) {
        return { action: 'silent' };
      }
      return {
        action: 'link_out',
        body: linkOutBody(options),
      };
    }
  }

  const allowance =
    (options.newUserFreeRequests ?? 0) + (options.referralCredits ?? 0);
  const used = options.freeRequestsUsed ?? 0;
  if (!options.linkedAccount && allowance > 0 && used < allowance) {
    return { action: 'run_capture', usesFreeAllowance: true };
  }

  const last = options.linkOutSentAt ? Date.parse(options.linkOutSentAt) : NaN;
  if (Number.isFinite(last) && now.getTime() - last < LINK_OUT_COOLDOWN_MS) {
    return { action: 'silent' };
  }

  return {
    action: 'link_out',
    body: linkOutBody(options),
  };
}

export function freePlanState(now = new Date()): UserPlanState {
  return createFreeSubscription({ userId: 'wa-guest', audience: 'buyer', now });
}
