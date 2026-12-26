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
 * Before capture: gate on request quota (start_request), not WhatsApp chat.
 * Free plan disables WhatsApp chat with vendors, but AskAlert capture on WhatsApp
 * may still run while monthly request quota remains.
 *
 * Pilot override must NOT skip this check — it only meant "capture without a paid
 * WhatsApp chat plan", which start_request already allows. Skipping the gate let
 * exhausted Free buyers finish new asks on WhatsApp.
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
  return `Thanks for messaging AskAlert. Sign in to continue on WhatsApp: ${site}/app/`;
}

function cooldownOrLinkOut(options: {
  config: WhatsAppInboundConfig;
  linkOutSentAt: string | null;
  linkOutBodyTemplate?: string;
  linkedAccount?: boolean;
  now: Date;
}): EntitlementGateResult {
  const last = options.linkOutSentAt ? Date.parse(options.linkOutSentAt) : NaN;
  if (Number.isFinite(last) && options.now.getTime() - last < LINK_OUT_COOLDOWN_MS) {
    return { action: 'silent' };
  }
  return {
    action: 'link_out',
    body: linkOutBody(options),
  };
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
  const pilot = options.pilotOverride || options.config.pilotCaptureOverride;

  if (options.planState) {
    const decision = checkEntitlement(options.planState, 'start_request', { now });
    if (decision.outcome === 'allow' || decision.outcome === 'warn_at_80') {
      return { action: 'run_capture' };
    }
    // Exhausted plan quota: never pilot-bypass (linked or not).
    return cooldownOrLinkOut({ ...options, now });
  }

  if (options.linkedAccount) {
    // Missing snapshot: fail closed so exhausted Free cannot slip through.
    return cooldownOrLinkOut({ ...options, now });
  }

  const allowance =
    (options.newUserFreeRequests ?? 0) + (options.referralCredits ?? 0);
  const used = options.freeRequestsUsed ?? 0;
  if (allowance > 0 && used < allowance) {
    return { action: 'run_capture', usesFreeAllowance: true };
  }

  // Pilot may open guest capture in lab/dev only. Linked Free quota is never skipped.
  if (pilot) {
    return { action: 'run_capture' };
  }

  return cooldownOrLinkOut({ ...options, now });
}

export function freePlanState(now = new Date()): UserPlanState {
  return createFreeSubscription({ userId: 'wa-guest', audience: 'buyer', now });
}
