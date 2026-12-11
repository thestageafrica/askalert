import { z } from 'zod';

export const disputeRowSchema = z.object({
  id: z.string(),
  booking_id: z.string(),
  status: z.string(),
  opened_by_role: z.string().nullable().optional(),
  stage_before: z.string().nullable().optional(),
  summary: z.string(),
  created_at: z.string(),
  decision: z.string().nullable().optional(),
  decision_amount_minor: z.number().int().nullable().optional(),
  decision_note: z.string().nullable().optional(),
  decided_at: z.string().nullable().optional(),
  paid_minor: z.number().int(),
  refunded_minor: z.number().int(),
  frozen_payout_minor: z.number().int(),
});
export type DisputeRow = z.infer<typeof disputeRowSchema>;

export const disputeListSchema = z.array(disputeRowSchema);

export type DisputeDecision = 'refund_full' | 'refund_partial' | 'release_to_vendor';

export const DECISION_LABELS: Record<DisputeDecision, string> = {
  refund_full: 'Refund in full',
  refund_partial: 'Refund part',
  release_to_vendor: 'Release to the vendor',
};

/** What the decision will do, in plain words, shown before the admin confirms. */
export function decisionExplainer(decision: DisputeDecision, row: DisputeRow): string {
  const left = Math.max(row.paid_minor - row.refunded_minor, 0);
  if (decision === 'refund_full') return `The buyer gets back everything still unrefunded (${kobo(left)}). The vendor payout is cancelled and the booking is cancelled.`;
  if (decision === 'refund_partial') return 'The buyer gets the amount you enter back. The vendor payout is reduced by the vendor share of it, and the rest is released to the vendor.';
  return 'Nothing is refunded. The payout is unfrozen and the booking carries on, so the vendor is paid.';
}

function kobo(minor: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

/** The values the form sends. Returns an error text when something is missing. */
export function buildDecisionArgs(
  claimId: string,
  decision: DisputeDecision,
  amountNaira: string,
  reason: string,
  row: DisputeRow,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  if (reason.trim().length < 10) return { ok: false, error: 'Write the reason for the decision (at least 10 characters).' };
  let amount: number | null = null;
  if (decision === 'refund_partial') {
    const n = Math.round(Number(amountNaira) * 100);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'Enter the amount to refund in naira.' };
    if (n > Math.max(row.paid_minor - row.refunded_minor, 0)) return { ok: false, error: 'That is more than is left to refund.' };
    amount = n;
  }
  return { ok: true, args: { p_claim_id: claimId, p_decision: decision, p_amount_minor: amount, p_reason: reason.trim() } };
}
