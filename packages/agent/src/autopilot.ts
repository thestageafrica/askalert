import { z } from 'zod';
import {
  BUYER_TAKEOVER_VENDOR_LINE,
  stepCounterAmount,
  type NegotiationSettings,
} from '@askalert/negotiation';
import { ASSISTANT_LABEL, formatAssistantOutbound } from './suggestions';
import { checkOutboundLeak } from './guardrails';

export { BUYER_TAKEOVER_VENDOR_LINE } from '@askalert/negotiation';

export const ADMIN_TEAM_LABEL = 'AskAlert team';

export const autopilotControlButtonActionSchema = z.enum([
  'pause',
  'resume',
  'stop',
  'take_over',
  'take_over_all',
  'hand_back',
]);
export type AutopilotControlButtonAction = z.infer<typeof autopilotControlButtonActionSchema>;

/** WhatsApp / in-app button ids: autopilot:{action}:{requestId} */
export function buildAutopilotControlButtons(requestId: string): Array<{
  id: string;
  title: string;
}> {
  return [
    { id: `autopilot:pause:${requestId}`, title: 'Pause' },
    { id: `autopilot:stop:${requestId}`, title: 'Stop' },
    { id: `autopilot:take_over:${requestId}`, title: 'Take over' },
    { id: `autopilot:hand_back:${requestId}`, title: 'Hand back' },
  ];
}

export function parseAutopilotControlButtonReply(
  replyId: string,
): { action: AutopilotControlButtonAction; requestId: string } | null {
  const match =
    /^autopilot:(pause|resume|stop|take_over|take_over_all|hand_back):([0-9a-f-]{36})$/i.exec(
      replyId.trim(),
    );
  if (!match) return null;
  return {
    action: match[1]!.toLowerCase() as AutopilotControlButtonAction,
    requestId: match[2]!,
  };
}

/**
 * Rules-first Autopilot counter. Never embeds the ceiling or target digits.
 */
export function draftAutopilotCounter(input: {
  lastVendorAmountMinor: number;
  settings: NegotiationSettings;
  round: number;
  vendorMessage?: string;
}): { draftBody: string; amountMinor: number } {
  const amountMinor = stepCounterAmount({
    lastVendorAmountMinor: input.lastVendorAmountMinor,
    targetMinor: input.settings.targetMinor,
    ceilingMinor: input.settings.ceilingMinor,
    round: Math.max(1, input.round),
  });

  // Stay a step under the private ceiling so digits never appear in outbound text.
  let safe = amountMinor;
  if (input.settings.ceilingMinor != null && safe >= input.settings.ceilingMinor) {
    safe = Math.max(5_000_00, input.settings.ceilingMinor - 1_000_00);
  }

  const naira = Math.round(safe / 100).toLocaleString('en-NG');
  let draftBody = `Thanks for the quote. Can you do ₦${naira} for the same scope?`;

  const msg = input.vendorMessage ?? '';
  if (/no|cannot|can't|refuse|final|last price/i.test(msg) && /price|₦|\d/.test(msg)) {
    draftBody = `Understood. If ₦${naira} works for the listed scope, we can move forward for buyer review.`;
  } else if (/pidgin|abeg|wetin|naf|how much/i.test(msg)) {
    draftBody = `Thanks o. Abeg, fit you do ₦${naira} for the same work?`;
  }

  return { draftBody, amountMinor: safe };
}

export function gateAutopilotOutbound(input: {
  body: string;
  amountMinor: number;
  ceilingMinor: number | null;
}): { ok: true; scrubbedBody: string } | { ok: false; reason: string; code: string } {
  if (input.ceilingMinor != null && input.amountMinor > input.ceilingMinor) {
    return { ok: false, reason: 'Counter exceeds private walk-away limit.', code: 'above_ceiling' };
  }
  const leak = checkOutboundLeak(
    input.body,
    input.ceilingMinor != null ? [input.ceilingMinor] : [],
  );
  if (leak.blocked) {
    return { ok: false, reason: leak.reason ?? 'leak', code: 'leak' };
  }
  return {
    ok: true,
    scrubbedBody: formatAssistantOutbound(input.body, { label: ASSISTANT_LABEL }),
  };
}

export function formatBuyerTakeoverVendorLine(): string {
  return BUYER_TAKEOVER_VENDOR_LINE;
}

export function formatAdminTakeoverOutbound(body: string): string {
  return formatAssistantOutbound(body, {
    label: ADMIN_TEAM_LABEL,
    includeDisclosure: false,
    disclosure: '',
  });
}

export function formatNegotiationSummaryForBuyer(input: {
  vendorAlias: string;
  state: string;
  lastVendorAmountMinor: number | null;
  lastBuyerAmountMinor: number | null;
  round: number;
}): string {
  const parts = [
    `Summary for ${input.vendorAlias}:`,
    `Status ${input.state}, round ${input.round}.`,
  ];
  if (input.lastVendorAmountMinor != null) {
    parts.push(
      `Their latest offer ₦${Math.round(input.lastVendorAmountMinor / 100).toLocaleString('en-NG')}.`,
    );
  }
  if (input.lastBuyerAmountMinor != null) {
    parts.push(
      `Last counter ₦${Math.round(input.lastBuyerAmountMinor / 100).toLocaleString('en-NG')}.`,
    );
  }
  parts.push('You are replying directly now. Masking still applies. Ask for Assist drafts any time.');
  return parts.join(' ');
}

/** Rough credit estimate before enabling Autopilot (session + expected AI turns). */
export function estimateAutopilotCreditCost(input: {
  sessionCostMinor: number;
  expectedAiCalls: number;
  aiCallCostMinor: number;
}): { estimatedMinor: number; breakdown: { session: number; aiCalls: number } } {
  const ai = Math.max(0, input.expectedAiCalls) * Math.max(0, input.aiCallCostMinor);
  const session = Math.max(0, input.sessionCostMinor);
  return {
    estimatedMinor: session + ai,
    breakdown: { session, aiCalls: ai },
  };
}
