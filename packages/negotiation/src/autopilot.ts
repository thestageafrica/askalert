import { z } from 'zod';
import { isWithinTarget, shouldStall } from './state-machine';
import type { NegotiationState } from './types';

export const autopilotControlStateSchema = z.enum([
  'AUTOPILOT_ACTIVE',
  'PAUSED',
  'BUYER_CONTROLLED',
  'ADMIN_CONTROLLED',
  'STOPPED',
]);
export type AutopilotControlState = z.infer<typeof autopilotControlStateSchema>;

export const autopilotControlActionSchema = z.enum([
  'pause',
  'resume',
  'stop',
  'take_over_vendor',
  'take_over_all',
  'hand_back',
]);
export type AutopilotControlAction = z.infer<typeof autopilotControlActionSchema>;

export const autopilotStopReasonSchema = z.enum([
  'within_target',
  'no_movement',
  'vendor_refused',
  'time_limit',
  'budget',
  'buyer_stop',
  'kill_switch',
  'loop',
  'credits_out',
  'admin_takeover',
  'shortlist_ready',
]);
export type AutopilotStopReason = z.infer<typeof autopilotStopReasonSchema>;

/** Whether the agent may auto-send on a vendor channel under this control state. */
export function canAutopilotSend(input: {
  controlState: AutopilotControlState | null | undefined;
  vendorBuyerControlled?: boolean;
}): boolean {
  if (!input.controlState || input.controlState !== 'AUTOPILOT_ACTIVE') {
    return false;
  }
  if (input.vendorBuyerControlled) {
    return false;
  }
  return true;
}

/**
 * Request-level control transitions.
 * take_over_vendor keeps AUTOPILOT_ACTIVE at request level (vendor flagged separately).
 */
export function nextAutopilotControlState(
  from: AutopilotControlState,
  action: AutopilotControlAction,
): AutopilotControlState {
  switch (action) {
    case 'pause':
      if (from === 'AUTOPILOT_ACTIVE') return 'PAUSED';
      throw new Error(`illegal_control:${from}:${action}`);
    case 'resume':
      if (from === 'PAUSED') return 'AUTOPILOT_ACTIVE';
      throw new Error(`illegal_control:${from}:${action}`);
    case 'stop':
      if (from === 'STOPPED' || from === 'ADMIN_CONTROLLED') {
        throw new Error(`illegal_control:${from}:${action}`);
      }
      return 'STOPPED';
    case 'take_over_all':
      if (from === 'STOPPED' || from === 'ADMIN_CONTROLLED') {
        throw new Error(`illegal_control:${from}:${action}`);
      }
      return 'BUYER_CONTROLLED';
    case 'take_over_vendor':
      // Scope is per vendor; request stays active or paused.
      if (from === 'STOPPED' || from === 'ADMIN_CONTROLLED' || from === 'BUYER_CONTROLLED') {
        throw new Error(`illegal_control:${from}:${action}`);
      }
      return from;
    case 'hand_back':
      if (from === 'BUYER_CONTROLLED' || from === 'PAUSED') return 'AUTOPILOT_ACTIVE';
      throw new Error(`illegal_control:${from}:${action}`);
    default: {
      const _exhaustive: never = action;
      throw new Error(`unknown_action:${_exhaustive}`);
    }
  }
}

export type AutopilotStopVerdict =
  | { stop: false }
  | { stop: true; reason: AutopilotStopReason };

/** Evaluate Autopilot stop conditions. Never accepts for the buyer. */
export function shouldStopAutopilot(input: {
  lastVendorAmountMinor: number | null;
  targetMinor: number | null;
  roundsWithoutMovement: number;
  vendorRefused: boolean;
  openedAtIso: string | null;
  roundHours: number;
  creditsRemaining: number | null;
  loopDetected?: boolean;
  killed?: boolean;
}): AutopilotStopVerdict {
  if (input.killed) {
    return { stop: true, reason: 'kill_switch' };
  }
  if (input.loopDetected) {
    return { stop: true, reason: 'loop' };
  }
  if (input.creditsRemaining != null && input.creditsRemaining <= 0) {
    return { stop: true, reason: 'credits_out' };
  }
  if (input.vendorRefused) {
    return { stop: true, reason: 'vendor_refused' };
  }
  if (
    input.lastVendorAmountMinor != null &&
    isWithinTarget(input.lastVendorAmountMinor, input.targetMinor)
  ) {
    return { stop: true, reason: 'within_target' };
  }
  if (
    shouldStall({
      roundsWithoutMovement: input.roundsWithoutMovement,
      vendorRefused: input.vendorRefused,
    })
  ) {
    return { stop: true, reason: 'no_movement' };
  }
  if (input.openedAtIso) {
    const opened = Date.parse(input.openedAtIso);
    if (Number.isFinite(opened)) {
      const limitMs = Math.max(1, input.roundHours) * 60 * 60 * 1000 * 3;
      if (Date.now() - opened > limitMs) {
        return { stop: true, reason: 'time_limit' };
      }
    }
  }
  return { stop: false };
}

/**
 * Loop detection: same buyer counter amount repeated, or identical outbound body.
 */
export function detectNegotiationLoop(input: {
  recentBuyerAmountsMinor: number[];
  recentOutboundBodies: string[];
}): boolean {
  const amounts = input.recentBuyerAmountsMinor.filter((n) => Number.isInteger(n) && n > 0);
  if (amounts.length >= 3) {
    const lastThree = amounts.slice(-3);
    if (lastThree.every((n) => n === lastThree[0])) {
      return true;
    }
  }
  const bodies = input.recentOutboundBodies
    .map((b) => b.trim().toLowerCase())
    .filter((b) => b.length > 0);
  if (bodies.length >= 3) {
    const lastThree = bodies.slice(-3);
    if (lastThree.every((b) => b === lastThree[0])) {
      return true;
    }
  }
  return false;
}

export function isTerminalNegotiation(state: NegotiationState): boolean {
  return state === 'AGREED' || state === 'WITHDRAWN' || state === 'EXPIRED';
}

export const BUYER_TAKEOVER_VENDOR_LINE = 'The buyer is now replying directly';
export const ADMIN_TAKEOVER_SYSTEM_LINE = 'A team member from AskAlert joined this chat';
export const ADMIN_LABEL = 'AskAlert team';
