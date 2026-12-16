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

/** A plain sentence for each reason the database can refuse a decision. */
export function disputeErrorText(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('permission_denied') || m.includes('not_authorised')) return 'Only operations or super admins can decide a booking issue.';
  if (m.includes('already_decided')) return 'Someone has already decided this case. Reload to see the decision.';
  if (m.includes('booking_not_disputed')) return 'The booking is no longer paused on this issue. Reload the case.';
  if (m.includes('not_a_booking_dispute')) return 'This case is not a live booking issue. Resolve it as a claim instead.';
  if (m.includes('use_booking_issues')) return 'This case is tied to a live booking. Use the booking decision (refund or release) instead.';
  if (m.includes('nothing_to_refund')) return 'There is nothing left to refund on this booking. Choose "Release to the vendor" instead.';
  if (m.includes('refund_exceeds_payment')) return 'That is more than is left to refund.';
  if (m.includes('amount_required')) return 'Enter the amount to refund.';
  if (m.includes('reason_required')) return 'Write a reason of at least 10 characters.';
  if (m.includes('claim_not_found')) return 'This case could not be found. Reload the page.';
  if (m.includes('refund')) return 'The refund could not be started, so nothing was changed. Try again; if it keeps failing, check the payment in Payments.';
  const code = /^[a-z_]{3,40}$/.exec(message.trim());
  return code ? `Could not save the decision (${code[0]}).` : 'Could not save the decision. Try again.';
}

export const CLAIM_OUTCOMES = [
  { value: 'vendor_refund', label: 'Refund the buyer', needsAmount: true, help: 'Records a refund against the latest payment on the booking.' },
  { value: 'goodwill_credit', label: 'Goodwill credit', needsAmount: true, help: 'Records a goodwill credit for the buyer.' },
  { value: 'reputation_action', label: 'Action on the vendor', needsAmount: false, help: 'Closes the case and records action against the vendor profile.' },
  { value: 'no_action', label: 'No action needed', needsAmount: false, help: 'Closes the case. Nothing changes for either side.' },
  { value: 'closed_other', label: 'Close: other', needsAmount: false, help: 'Closes the case for a reason written in the note.' },
] as const;

/** Whole naira text to kobo, or null if it is not a positive amount. */
export function nairaToKobo(text: string): number | null {
  const n = Math.round(Number(text) * 100);
  return Number.isFinite(n) && n > 0 ? n : null;
}
