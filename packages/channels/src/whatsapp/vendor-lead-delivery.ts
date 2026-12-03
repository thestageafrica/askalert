/**
 * Prompt 59: choose how to deliver a vendor lead (interactive vs template).
 */
import { isWithinCustomerCareWindow } from './send-gate';
import type { ReplyMode } from './send-gate';

export type VendorLeadDeliveryInput = {
  lastInboundAt: string | null;
  nowMs?: number;
  alertsPaused: boolean;
  remainingLeadAllowance: number;
  liveEnabled: boolean;
  replyMode: ReplyMode;
  phoneE164: string;
  allowlist: Set<string>;
};

export type VendorLeadDeliveryDecision =
  | {
      action: 'interactive';
      reason: 'window_open';
    }
  | {
      action: 'template';
      templateEvent: 'lead_alert';
      reason: 'window_closed';
    }
  | {
      action: 'skip';
      reason:
        | 'alerts_paused'
        | 'allowance_exhausted'
        | 'not_allowlisted'
        | 'live_disabled'
        | 'reply_mode_off';
    };

export function decideVendorLeadDelivery(
  input: VendorLeadDeliveryInput,
): VendorLeadDeliveryDecision {
  if (input.alertsPaused) {
    return { action: 'skip', reason: 'alerts_paused' };
  }
  if (input.remainingLeadAllowance <= 0) {
    return { action: 'skip', reason: 'allowance_exhausted' };
  }
  if (!input.liveEnabled) {
    return { action: 'skip', reason: 'live_disabled' };
  }
  if (input.replyMode === 'off') {
    return { action: 'skip', reason: 'reply_mode_off' };
  }
  if (input.replyMode === 'allowlist' && !input.allowlist.has(input.phoneE164)) {
    return { action: 'skip', reason: 'not_allowlisted' };
  }

  const now = new Date(input.nowMs ?? Date.now());
  if (isWithinCustomerCareWindow(input.lastInboundAt, now)) {
    return { action: 'interactive', reason: 'window_open' };
  }
  return { action: 'template', templateEvent: 'lead_alert', reason: 'window_closed' };
}

export function vendorLeadOutboxPayload(input: {
  leadId: string;
  leadRef: string;
  body: string;
  buttons?: Array<{ id: string; title: string }>;
  mode: 'interactive' | 'template';
}): Record<string, unknown> {
  if (input.mode === 'template') {
    return {
      channel: 'whatsapp',
      kind: 'template',
      notificationEvent: 'lead_alert',
      leadId: input.leadId,
      leadRef: input.leadRef,
    };
  }
  return {
    channel: 'whatsapp',
    kind: 'interactive_buttons',
    body: input.body,
    buttons: input.buttons ?? [],
    leadId: input.leadId,
    leadRef: input.leadRef,
  };
}
