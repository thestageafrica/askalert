/**
 * Prompt 101: choose how to deliver a relayed Ask / chat message to the recipient.
 */
import { isAllowlisted, isWithinCustomerCareWindow } from './send-gate';
import type { ReplyMode } from './send-gate';

export type AskRelayDeliveryInput = {
  lastInboundAt: string | null;
  nowMs?: number;
  /** Recipient still has WhatsApp service entitlement (or free window). */
  whatsappEnabled: boolean;
  liveEnabled: boolean;
  replyMode: ReplyMode;
  phoneE164: string;
  allowlist: Iterable<string>;
  quietHours: boolean;
};

export type AskRelaySkipReason =
  | 'quiet_hours'
  | 'not_allowlisted'
  | 'live_disabled'
  | 'reply_mode_off'
  | 'entitlement_blocked'
  | 'no_phone'
  | 'window_closed';

export type AskRelayDeliveryDecision =
  | { action: 'whatsapp'; reason: 'window_open' }
  | { action: 'fallback'; channels: Array<'in_app' | 'push'>; reason: AskRelaySkipReason };

export function decideAskRelayDelivery(
  input: AskRelayDeliveryInput,
): AskRelayDeliveryDecision {
  if (!input.phoneE164.trim()) {
    return { action: 'fallback', channels: ['in_app', 'push'], reason: 'no_phone' };
  }
  if (!input.liveEnabled) {
    return { action: 'fallback', channels: ['in_app', 'push'], reason: 'live_disabled' };
  }
  if (input.replyMode === 'off') {
    return { action: 'fallback', channels: ['in_app', 'push'], reason: 'reply_mode_off' };
  }
  if (input.replyMode === 'allowlist' && !isAllowlisted(input.allowlist, input.phoneE164)) {
    return { action: 'fallback', channels: ['in_app', 'push'], reason: 'not_allowlisted' };
  }
  if (input.quietHours) {
    return { action: 'fallback', channels: ['in_app'], reason: 'quiet_hours' };
  }
  if (!input.whatsappEnabled) {
    return { action: 'fallback', channels: ['in_app', 'push'], reason: 'entitlement_blocked' };
  }

  const now = new Date(input.nowMs ?? Date.now());
  if (isWithinCustomerCareWindow(input.lastInboundAt, now)) {
    return { action: 'whatsapp', reason: 'window_open' };
  }
  return { action: 'fallback', channels: ['in_app', 'push'], reason: 'window_closed' };
}

/** Parse `lead:ask`, `lead:ask:{leadId}`, or legacy `lead:ask`. */
export function parseLeadAskButtonReply(
  replyId: string,
): { leadId: string | null } | null {
  const trimmed = replyId.trim();
  if (trimmed === 'lead:ask') {
    return { leadId: null };
  }
  const match = /^lead:ask:([0-9a-f-]{36})$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  return { leadId: match[1]! };
}

/** Parse `lead:pick:{leadId}` ambiguity buttons. */
export function parseLeadPickButtonReply(replyId: string): { leadId: string } | null {
  const match = /^lead:pick:([0-9a-f-]{36})$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return { leadId: match[1]! };
}

/** Parse lead-scoped quote/decline ids: `lead:quote:{uuid}` etc. */
export function parseLeadActionButtonReply(
  replyId: string,
): { action: 'quote' | 'decline' | 'rate_card'; leadId: string | null } | null {
  const trimmed = replyId.trim();
  const scoped = /^lead:(quote|decline|rate_card):([0-9a-f-]{36})$/i.exec(trimmed);
  if (scoped) {
    return {
      action: scoped[1]!.toLowerCase() as 'quote' | 'decline' | 'rate_card',
      leadId: scoped[2]!,
    };
  }
  if (trimmed === 'lead:quote') {
    return { action: 'quote', leadId: null };
  }
  if (trimmed === 'lead:decline') {
    return { action: 'decline', leadId: null };
  }
  if (trimmed === 'lead:rate_card') {
    return { action: 'rate_card', leadId: null };
  }
  return null;
}

/** Re-export Prompt 102 Assist WA buttons for inbound routing. */
export { parseAssistSuggestionButtonReply } from '@askalert/core';

export function buildVendorAskTypePrompt(): string {
  return 'Type your question for the buyer. Keep it short — no phone numbers.';
}

export function buildLeadAmbiguityPrompt(): string {
  return 'Which lead is this about?';
}

export function askRelayOutboxPayload(input: {
  conversationId: string;
  messageId?: string;
  body: string;
  requestId?: string | null;
}): Record<string, unknown> {
  return {
    channel: 'whatsapp',
    kind: 'text',
    body: input.body,
    conversationId: input.conversationId,
    messageId: input.messageId ?? null,
    requestId: input.requestId ?? null,
  };
}
