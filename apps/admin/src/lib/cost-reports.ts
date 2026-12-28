import { z } from 'zod';

export const costReportSchema = z.object({
  extra_request_minor: z.number().int().nullable(),
  whatsapp_counted_from: z.string().nullable(),
  unlinked_ai_calls: z.number().int(),
  unlinked_whatsapp: z.number().int(),
  rows: z.array(z.object({
    period: z.string(),
    requests: z.number().int(),
    ai_calls: z.number().int(),
    ai_per_request: z.number(),
    ai_cost_minor_per_request: z.number().int(),
    whatsapp_requests: z.number().int(),
    whatsapp_sent: z.number().int().nullable(),
    whatsapp_per_request: z.number().nullable(),
  })),
});
export type CostReport = z.infer<typeof costReportSchema>;

/** The averages over everything listed: totals divided by requests, not an average of averages. */
export function costAverages(rows: CostReport['rows']) {
  const sum = (pick: (r: CostReport['rows'][number]) => number) => rows.reduce((n, r) => n + pick(r), 0);
  const requests = sum((r) => r.requests);
  const counted = sum((r) => r.whatsapp_requests);
  return {
    requests,
    ai: requests ? sum((r) => r.ai_calls) / requests : null,
    aiCostMinor: requests ? Math.round(sum((r) => r.ai_cost_minor_per_request * r.requests) / requests) : null,
    whatsapp: counted ? sum((r) => r.whatsapp_sent ?? 0) / counted : null,
  };
}

export const walletMismatchSchema = z.array(z.object({
  user_id: z.string(), mode: z.enum(['buyer', 'vendor']), balance_minor: z.number().int(), ledger_minor: z.number().int(),
}));
export type WalletMismatches = z.infer<typeof walletMismatchSchema>;
