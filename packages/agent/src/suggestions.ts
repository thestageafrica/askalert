import { z } from 'zod';
import { checkOutboundLeak } from './guardrails';
import { validateCounterProposal } from '@askalert/negotiation';
import type { NegotiationSettings, NegotiationState } from '@askalert/negotiation';

export const ASSISTANT_LABEL = 'AskAlert assistant';

export const ASSISTANT_DISCLOSURE =
  "I am AskAlert's AI assistant acting for a customer. Vendors can ask for a human any time.";

export const assistSuggestionStatusSchema = z.enum([
  'pending',
  'approved',
  'edited',
  'skipped',
  'cancelled',
  'expired',
  'budget_stop',
]);
export type AssistSuggestionStatus = z.infer<typeof assistSuggestionStatusSchema>;

export const assistSuggestionSchema = z.object({
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  requestId: z.string().uuid().nullable(),
  status: assistSuggestionStatusSchema,
  draftBody: z.string().min(1),
  finalBody: z.string().nullable().optional(),
  skipReason: z.string().nullable().optional(),
  amountMinor: z.number().int().positive().nullable().optional(),
  model: z.string().nullable().optional(),
});
export type AssistSuggestion = z.infer<typeof assistSuggestionSchema>;

export const assistResolveActionSchema = z.enum(['send', 'edit', 'skip']);
export type AssistResolveAction = z.infer<typeof assistResolveActionSchema>;

/** WhatsApp button ids: assist:send|edit|skip:{uuid} */
export { parseAssistSuggestionButtonReply } from '@askalert/core';

export function buildAssistSuggestionButtons(suggestionId: string): Array<{
  id: string;
  title: string;
}> {
  return [
    { id: `assist:send:${suggestionId}`, title: 'Send' },
    { id: `assist:edit:${suggestionId}`, title: 'Edit' },
    { id: `assist:skip:${suggestionId}`, title: 'Skip' },
  ];
}

export function formatAssistantOutbound(
  body: string,
  options?: { includeDisclosure?: boolean; label?: string; disclosure?: string },
): string {
  const label = options?.label ?? ASSISTANT_LABEL;
  const disclosure = options?.disclosure ?? ASSISTANT_DISCLOSURE;
  const trimmed = body.trim();
  if (!trimmed) return '';
  const includeDisclosure = options?.includeDisclosure !== false;
  if (includeDisclosure && !trimmed.toLowerCase().includes(disclosure.toLowerCase().slice(0, 24))) {
    if (!trimmed.toLowerCase().includes(label.toLowerCase())) {
      return `${label}\n${disclosure}\n\n${trimmed}`.slice(0, 4096);
    }
    return `${disclosure}\n\n${trimmed}`.slice(0, 4096);
  }
  if (!trimmed.toLowerCase().includes(label.toLowerCase())) {
    return `${label}\n\n${trimmed}`.slice(0, 4096);
  }
  return trimmed.slice(0, 4096);
}

/**
 * Rules-first Assist draft from a vendor message. Never embeds the ceiling.
 */
export function draftAssistReply(input: {
  vendorMessage: string;
  ceilingMinor: number | null;
}): { draftBody: string; amountMinor: number | null } {
  const cleaned = input.vendorMessage.replace(/,/g, '');
  const nairaMatch =
    cleaned.match(/₦\s*(\d+(?:\.\d+)?)\s*(k)?/i) ??
    cleaned.match(/\b(\d+(?:\.\d+)?)\s*(k)?\b/i);

  let amountMinor: number | null = null;
  if (nairaMatch) {
    let naira = Number(nairaMatch[1]);
    if ((nairaMatch[2] ?? '').toLowerCase() === 'k') naira *= 1_000;
    if (naira < 5_000_000) amountMinor = Math.round(naira * 100);
    else amountMinor = Math.round(naira);
  }

  if (amountMinor != null && amountMinor > 0) {
    let counter = Math.max(5_000_00, Math.round(amountMinor * 0.9));
    if (input.ceilingMinor != null) {
      counter = Math.min(counter, input.ceilingMinor);
      // Stay a step under the private ceiling so the digits never appear.
      if (counter >= input.ceilingMinor) {
        counter = Math.max(5_000_00, input.ceilingMinor - 1_000_00);
      }
    }
    const draftBody = `Thanks for the quote. Can you do ₦${Math.round(counter / 100).toLocaleString('en-NG')} for the same scope?`;
    return { draftBody, amountMinor: counter };
  }

  if (/when|available|date|time|saturday|sunday/i.test(input.vendorMessage)) {
    return {
      draftBody:
        'Thanks — that timing works on our side if the price is still as quoted. Please confirm.',
      amountMinor: null,
    };
  }

  return {
    draftBody: 'Thanks for the update. Please confirm your best price for the listed scope.',
    amountMinor: null,
  };
}

export type AssistApproveGate =
  | { ok: true; scrubbedBody: string }
  | { ok: false; reason: string; code: string };

/** Run P86 policy + leak guard before an approved Assist send. */
const CONTACT_OR_CEILING =
  /(\+?\d[\d\s-]{7,}\d)|(@[a-z0-9.-]+\.[a-z]{2,})|(budget|ceiling|walk[\s-]?away|max(?:imum)?\s*(?:price|budget))/i;

export function gateAssistApproval(input: {
  body: string;
  amountMinor: number | null;
  ceilingMinor: number | null;
  settings: NegotiationSettings;
  state: NegotiationState;
  lastVendorAmountMinor: number | null;
  round?: number;
}): AssistApproveGate {
  const leak = checkOutboundLeak(
    input.body,
    input.ceilingMinor != null ? [input.ceilingMinor] : [],
  );
  if (leak.blocked || CONTACT_OR_CEILING.test(input.body)) {
    return {
      ok: false,
      reason: leak.reason ?? 'Message looks like it leaks contact details or a private budget.',
      code: 'leak',
    };
  }

  if (input.amountMinor != null && input.amountMinor > 0) {
    const verdict = validateCounterProposal({
      proposal: {
        amountMinor: input.amountMinor,
        currency: 'NGN',
        message: input.body,
        round: input.round ?? 1,
        inspectionFeeMinor: null,
      },
      settings: input.settings,
      state: input.state,
      lastVendorAmountMinor: input.lastVendorAmountMinor,
    });
    if (!verdict.ok) {
      return {
        ok: false,
        reason: verdict.reason ?? 'Policy blocked this reply.',
        code: verdict.code ?? 'policy',
      };
    }
    return {
      ok: true,
      scrubbedBody: formatAssistantOutbound(verdict.scrubbedMessage ?? input.body),
    };
  }

  return { ok: true, scrubbedBody: formatAssistantOutbound(input.body) };
}
