import { z } from 'zod';

export const caseRecommendationSchema = z.object({
  outcome: z.enum(['refund_full', 'pay_vendor', 'review']),
  clear: z.boolean(),
  summary: z.string(),
  fee_minor: z.number().int(),
  refunded_minor: z.number().int(),
  left_minor: z.number().int(),
  left_words: z.string().nullish(),
  checks: z.array(z.object({ key: z.string(), label: z.string(), ok: z.boolean() })),
});
export type CaseRecommendation = z.infer<typeof caseRecommendationSchema>;

export const visitCaseSchema = z.object({
  id: z.string(),
  booking_id: z.string(),
  status: z.enum(['open', 'closed']),
  reason: z.string(),
  opened_at: z.string(),
  closed_reason: z.string().nullable().optional(),
  hours_open: z.number().int(),
  visit_at: z.string().nullable().optional(),
  arrived_at: z.string().nullable().optional(),
  arrival_proof: z.string().nullable().optional(),
  buyer_ready_at: z.string().nullable().optional(),
  stage: z.string(),
  vendor_name: z.string().nullable().optional(),
  vendor_phone: z.string().nullable().optional(),
  buyer_name: z.string().nullable().optional(),
  buyer_user_id: z.string().nullable().optional(),
  vendor_profile_id: z.string().nullable().optional(),
  buyer_phone: z.string().nullable().optional(),
  recommendation: caseRecommendationSchema.nullable().optional(),
  decision: z.string().nullable().optional(),
  decision_amount_minor: z.number().int().nullable().optional(),
  decision_note: z.string().nullable().optional(),
  decided_at: z.string().nullable().optional(),
  add_strike: z.boolean().optional(),
  timeline: z.array(z.object({ event_key: z.string(), actor_role: z.string().nullable().optional(), at: z.string() })),
});
export type VisitCase = z.infer<typeof visitCaseSchema>;
export const visitCaseListSchema = z.array(visitCaseSchema);

export type CaseOutcome = 'refund_full' | 'refund_partial' | 'pay_vendor' | 'dismiss';

export const OUTCOME_LABELS: Record<CaseOutcome, string> = {
  refund_full: 'Refund the buyer in full',
  refund_partial: 'Refund part',
  pay_vendor: 'Pay the vendor',
  dismiss: 'Keep the visit as booked',
};

export const REASON_LABELS: Record<string, string> = {
  nobody_checked_in: 'Nobody checked in',
  vendor_absent: 'The vendor never checked in',
  buyer_absent: 'The vendor checked in; the buyer never said they were ready',
  code_missing: 'Both said they were there, but the code was not entered',
  viewing_disputed: 'The buyer says the viewing did not happen',
};

function naira(minor: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

/** What the decision will do, in plain words, shown before the admin confirms. */
export function outcomeExplainer(outcome: CaseOutcome, c: VisitCase): string {
  const left = c.recommendation?.left_minor ?? 0;
  if (outcome === 'refund_full') return `The buyer gets back ${naira(left)}. The vendor payout is cancelled and the booking is closed.`;
  if (outcome === 'refund_partial') return 'The buyer gets the amount you enter back. The booking is closed and the rest goes to the vendor.';
  if (outcome === 'pay_vendor') return 'Nothing is refunded. The booking is closed and the vendor payout is ready on the Payouts screen.';
  return 'Nothing changes. The visit stays open as booked and the vendor payout is no longer stopped.';
}

/** The values the form sends. Returns an error text when something is missing. */
export function buildCaseArgs(
  c: VisitCase,
  outcome: CaseOutcome,
  amountNaira: string,
  reason: string,
  strike: boolean,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  if (reason.trim().length < 10) return { ok: false, error: 'Write a note for the record (at least 10 characters).' };
  let amount: number | null = null;
  if (outcome === 'refund_partial') {
    const n = Math.round(Number(amountNaira) * 100);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'Enter the amount to refund in naira.' };
    if (n > (c.recommendation?.left_minor ?? 0)) return { ok: false, error: 'That is more than is left to refund.' };
    amount = n;
  }
  return {
    ok: true,
    args: {
      p_case_id: c.id,
      p_outcome: outcome,
      p_amount_minor: amount,
      p_reason: reason.trim(),
      p_add_strike: strike && (outcome === 'refund_full' || outcome === 'refund_partial'),
    },
  };
}

const EVENT_LABELS: Record<string, string> = {
  visit_time_set: 'Visit time set',
  visit_rescheduled: 'Visit moved',
  buyer_ready: 'Buyer said they were ready',
  vendor_arrived: 'Vendor checked in',
  vendor_code_added: 'Vendor added the code',
  visit_case_opened: 'Case opened',
  visit_case_resolved: 'Case decided',
  inspection_fee_paid: 'Inspection fee paid',
};

export function eventLabel(key: string): string {
  return EVENT_LABELS[key] ?? key.replaceAll('_', ' ');
}
