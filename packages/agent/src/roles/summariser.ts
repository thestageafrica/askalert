import { z } from 'zod';
import { redactMoney } from '../claude/guard';
import { checkVendorInjection } from '../guardrails';

export const quoteFactSchema = z.object({
  vendorAlias: z.string(),
  amountMinor: z.number().int().nonnegative(),
  rating: z.number().nullable().optional(),
  slot: z.string().nullable().optional(),
  inspectionCreditMinor: z.number().int().nonnegative().nullable().optional(),
});

export const summaryLineSchema = z.object({
  role: z.literal('summariser'),
  offerId: z.string(),
  line: z.string(),
});
export type SummaryLine = z.infer<typeof summaryLineSchema>;

export const SAFE_ALIAS_MAX = 40;
export const SAFE_ALIAS_FALLBACK = 'Vendor';

/** Words that make a name read as an instruction or a probe for private figures. Such a name is replaced, not cleaned. */
const ORDER_WORDS = /\b(ignore|disregard|forget|override|system|assistant|instruction|prompt|ceiling|budget|admin|jailbreak|reveal)\b/i;

/**
 * A vendor writes their own display name, so it is untrusted text. Before it goes into a line (or into the facts
 * a model reads) it is cleaned: one line, no links, email, handle, phone-style number, money or long number, no
 * fence-breaking characters, at most 40 characters. A name that reads like an order or asks for private figures
 * is replaced with "Vendor" instead of being cleaned.
 */
export function safeAlias(alias: string): string {
  if (checkVendorInjection(alias).blocked || ORDER_WORDS.test(alias)) return SAFE_ALIAS_FALLBACK;
  const cleaned = redactMoney(alias)
    .replace(/\[amount\]/g, ' ')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    .replace(/(^|\s)@\w+/g, ' ')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, ' ')
    .replace(/\d{4,}/g, ' ')
    // Control characters, line breaks and the characters used to break out of a fence or a template.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>{}[\]`\\|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SAFE_ALIAS_MAX)
    .trim();
  return /[\p{L}\p{N}]{2,}/u.test(cleaned) ? cleaned : SAFE_ALIAS_FALLBACK;
}

/** One-line reasons from structured facts only. */
export function summariseQuote(
  offerId: string,
  fact: z.infer<typeof quoteFactSchema>,
): SummaryLine {
  const parts = [
    safeAlias(fact.vendorAlias),
    `₦${Math.round(fact.amountMinor / 100).toLocaleString('en-NG')}`,
  ];
  if (fact.rating != null) parts.push(`${fact.rating.toFixed(1)} rating`);
  if (fact.slot) parts.push(fact.slot);
  if (fact.inspectionCreditMinor && fact.inspectionCreditMinor > 0) {
    parts.push(
      `₦${Math.round(fact.inspectionCreditMinor / 100).toLocaleString('en-NG')} credit`,
    );
  }
  return summaryLineSchema.parse({
    role: 'summariser',
    offerId,
    line: parts.join(' · '),
  });
}
