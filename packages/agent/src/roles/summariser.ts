import { z } from 'zod';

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

/** One-line reasons from structured facts only. */
export function summariseQuote(
  offerId: string,
  fact: z.infer<typeof quoteFactSchema>,
): SummaryLine {
  const parts = [
    fact.vendorAlias,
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
