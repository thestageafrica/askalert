/**
 * Prompt 100: choose how to deliver buyer quote updates (interactive card vs template).
 */
import {
  buildWhatsAppQuoteCard,
  parseAskQuestionButtonReply,
  type QuoteCardOption,
} from '@askalert/core';
import { isAllowlisted, isWithinCustomerCareWindow } from './send-gate';
import type { ReplyMode } from './send-gate';

export { parseAskQuestionButtonReply };

export type BuyerQuoteDeliveryInput = {
  lastInboundAt: string | null;
  nowMs?: number;
  whatsappEnabled: boolean;
  /** True when a one-off free WA nudge is still available for this request. */
  freeNudgeAvailable: boolean;
  liveEnabled: boolean;
  replyMode: ReplyMode;
  phoneE164: string;
  allowlist: Iterable<string>;
  quietHours: boolean;
};

export type BuyerQuoteSkipReason =
  | 'quiet_hours'
  | 'not_allowlisted'
  | 'live_disabled'
  | 'reply_mode_off'
  | 'entitlement_blocked'
  | 'no_phone'
  | 'no_identity';

export type BuyerQuoteDeliveryDecision =
  | { action: 'interactive'; reason: 'window_open' }
  | {
      action: 'template';
      templateEvent: 'quotes_ready';
      reason: 'window_closed' | 'free_nudge';
    }
  | { action: 'skip'; reason: BuyerQuoteSkipReason };

export function decideBuyerQuoteDelivery(
  input: BuyerQuoteDeliveryInput,
): BuyerQuoteDeliveryDecision {
  if (!input.phoneE164.trim()) {
    return { action: 'skip', reason: 'no_phone' };
  }
  if (!input.liveEnabled) {
    return { action: 'skip', reason: 'live_disabled' };
  }
  if (input.replyMode === 'off') {
    return { action: 'skip', reason: 'reply_mode_off' };
  }
  if (input.replyMode === 'allowlist' && !isAllowlisted(input.allowlist, input.phoneE164)) {
    return { action: 'skip', reason: 'not_allowlisted' };
  }
  if (input.quietHours) {
    return { action: 'skip', reason: 'quiet_hours' };
  }

  if (!input.whatsappEnabled) {
    if (input.freeNudgeAvailable) {
      return { action: 'template', templateEvent: 'quotes_ready', reason: 'free_nudge' };
    }
    return { action: 'skip', reason: 'entitlement_blocked' };
  }

  const now = new Date(input.nowMs ?? Date.now());
  if (isWithinCustomerCareWindow(input.lastInboundAt, now)) {
    return { action: 'interactive', reason: 'window_open' };
  }
  return { action: 'template', templateEvent: 'quotes_ready', reason: 'window_closed' };
}

export function buyerQuoteOutboxPayload(input: {
  requestId: string;
  deliveryId: string;
  mode: 'interactive' | 'template';
  body: string;
  buttons?: Array<{ id: string; title: string }>;
  templateValues?: Record<string, string>;
  compareUrl: string;
  freeNudge?: boolean;
}): Record<string, unknown> {
  if (input.mode === 'template') {
    return {
      channel: 'whatsapp',
      kind: 'template',
      notificationEvent: 'quotes_ready',
      templateName: 'askalert_quotes_ready',
      templateValues: input.templateValues ?? {},
      templateButtonValue: input.requestId,
      requestId: input.requestId,
      deliveryId: input.deliveryId,
      freeNudge: Boolean(input.freeNudge),
      compareUrl: input.compareUrl,
    };
  }
  return {
    channel: 'whatsapp',
    kind: 'buttons',
    body: input.body,
    buttons: input.buttons ?? [],
    requestId: input.requestId,
    deliveryId: input.deliveryId,
    compareUrl: input.compareUrl,
  };
}

export function buildBuyerQuoteCardPayload(input: {
  sentAtMs?: number;
  requestId: string;
  deliveryId: string;
  options: QuoteCardOption[];
  compareUrl: string;
  formatMoney: (amountMinor: number, currency: string) => string;
}): {
  card: ReturnType<typeof buildWhatsAppQuoteCard>;
  outbox: Record<string, unknown>;
  quoteIds: string[];
} {
  const card = buildWhatsAppQuoteCard({
    sentAtMs: input.sentAtMs,
    requestId: input.requestId,
    options: input.options,
    compareUrl: input.compareUrl,
    formatMoney: input.formatMoney,
  });
  return {
    card,
    quoteIds: card.quoteIds,
    outbox: buyerQuoteOutboxPayload({
      requestId: input.requestId,
      deliveryId: input.deliveryId,
      mode: 'interactive',
      body: card.body,
      buttons: card.buttons,
      compareUrl: input.compareUrl,
    }),
  };
}
