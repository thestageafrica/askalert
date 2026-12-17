import { z } from 'zod';
import { requireLiteralAmount } from '../claude/guard';
import { parseVendorQuote } from '../tool-handlers';

export const vendorLiaisonReplySchema = z.object({
  role: z.literal('vendor_liaison'),
  kind: z.enum(['explain_lead', 'quote_parse', 'process_faq', 'clarify']),
  body: z.string(),
  parsedQuote: z
    .object({
      amountMinor: z.number().int().positive().nullable(),
      currency: z.literal('NGN'),
      confidence: z.number().min(0).max(1),
      needsConfirmation: z.boolean(),
    })
    .nullable(),
  confidence: z.number().min(0).max(1),
  needsClaude: z.boolean(),
});
export type VendorLiaisonReply = z.infer<typeof vendorLiaisonReplySchema>;

export type VendorLeadFacts = {
  summary: string | null;
  areaSlug: string | null;
  categorySlug: string | null;
};

const PROCESS =
  /(how (do|to)|process|when (do|will)|payment|payout|booking|what is this)/i;
const EXPLAIN = /(explain|what|lead|job|scope)/i;
const QUOTEISH = /(₦|naira|ngn|\d+\s*k\b|quote|price|rate|charge|cost|fit do|na )/i;

/**
 * Rules-first vendor liaison. Pidgin-friendly plain English. Never invents prices.
 */
export function answerVendorLiaison(
  message: string,
  facts: VendorLeadFacts,
): VendorLiaisonReply {
  const clean = message.trim();

  if (QUOTEISH.test(clean) && /\d/.test(clean)) {
    const parsed = parseVendorQuote(clean);
    // An amount is used only if it is written in the message; anything else goes to a person to confirm.
    const literal = requireLiteralAmount(parsed.amountMinor == null ? null : parsed.amountMinor / 100, clean);
    if (parsed.amountMinor != null && parsed.confidence >= 0.5 && literal.ok) {
      const naira = Math.round(parsed.amountMinor / 100).toLocaleString('en-NG');
      return vendorLiaisonReplySchema.parse({
        role: 'vendor_liaison',
        kind: 'quote_parse',
        body: `I read your quote as about ₦${naira}. Reply YES to confirm, or send the correct amount.`,
        parsedQuote: {
          amountMinor: parsed.amountMinor,
          currency: 'NGN',
          confidence: parsed.confidence,
          needsConfirmation: true,
        },
        confidence: parsed.confidence,
        needsClaude: false,
      });
    }
    return vendorLiaisonReplySchema.parse({
      role: 'vendor_liaison',
      kind: 'quote_parse',
      body: 'Please confirm your total price in naira (example: 85000). I will log it for the buyer.',
      parsedQuote: null,
      confidence: 0.4,
      needsClaude: true,
    });
  }

  if (PROCESS.test(clean)) {
    return vendorLiaisonReplySchema.parse({
      role: 'vendor_liaison',
      kind: 'process_faq',
      body: `This lead is for ${facts.summary ?? 'this request'} in ${facts.areaSlug ?? 'the listed area'}. Quote in AskAlert, keep chat here, and payout follows a completed booking. No sharing phones until booking.`,
      parsedQuote: null,
      confidence: 0.85,
      needsClaude: false,
    });
  }

  if (EXPLAIN.test(clean) || clean.length < 8) {
    return vendorLiaisonReplySchema.parse({
      role: 'vendor_liaison',
      kind: 'explain_lead',
      body: `Lead summary: ${facts.summary ?? 'Open request'}. Area: ${facts.areaSlug ?? 'not set'}. Reply with your price or ask a short question — the buyer sees it through AskAlert.`,
      parsedQuote: null,
      confidence: 0.8,
      needsClaude: false,
    });
  }

  return vendorLiaisonReplySchema.parse({
    role: 'vendor_liaison',
    kind: 'clarify',
    body: 'Abeg send your quote as a number (naira), or ask a short process question. I am AskAlert assistant for this lead.',
    parsedQuote: null,
    confidence: 0.5,
    needsClaude: true,
  });
}
