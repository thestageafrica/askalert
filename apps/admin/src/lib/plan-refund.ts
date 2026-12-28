import { z } from 'zod';

export const planRefundSchema = z.object({
  payment_id: z.string(), plan: z.string().nullable(), mode: z.string().nullable(),
  paid_minor: z.number().int(), vat_minor: z.number().int(), processing_fee_minor: z.number().int(),
  provider_cost_minor: z.number().int().nullable(), cost_kept_minor: z.number().int(),
  price_refund_minor: z.number().int(), fee_refund_minor: z.number().int(), refund_minor: z.number().int(), askalert_cost_minor: z.number().int(),
  paid_at: z.string(), window_ends_at: z.string(), waiting: z.boolean(),
  blocked: z.string().nullable(), reasons: z.array(z.string()), eligible: z.boolean(), second_approval: z.boolean(),
  requests: z.array(z.object({
    id: z.string(), status: z.enum(['pending', 'approved', 'rejected']), amount_minor: z.number().int(), goodwill: z.boolean(), reason: z.string().nullable(),
    requested_at: z.string(), requested_by: z.string().nullable(), mine: z.boolean(),
    decided_at: z.string().nullable(), decided_by: z.string().nullable(), decision_note: z.string().nullable(), refund_status: z.string().nullable(),
  })),
});
export type PlanRefund = z.infer<typeof planRefundSchema>;

export const isPlanPurpose = (purpose: string | null | undefined) => ['plan', 'buyer_starter', 'vendor_pro'].includes(purpose ?? '');

export const BLOCKED_WORDS: Record<string, string> = {
  already_refunded: 'A refund was already made for this payment.',
  not_paid: 'This payment is not marked as paid.',
  no_plan_found: 'No plan is linked to this payment, so it cannot be ended and refunded here.',
  plan_over: 'This plan is already over.',
  later_plan_first: 'A plan bought later is waiting behind this one. Refund the later one first.',
  nothing_to_return: 'The provider’s charge is as large as the price, so nothing is left to return.',
};
export const OUTSIDE_WORDS: Record<string, string> = {
  window_over: 'The refund window is over.',
  used: 'A request, lead or chat message was already used from this plan.',
  upgrade: 'It was bought as an upgrade, so unused days of an older plan paid for part of it. Those days do not come back.',
};

const PROBLEMS: readonly [string, string][] = [
  ['permission_denied', 'Only a super admin or finance can do this.'],
  ['reason_required', 'Write a reason of at least 10 characters.'],
  ['goodwill_needed', 'This plan is outside the refund policy now. It may have been used in the meantime. Ask again as a goodwill refund.'],
  ['refund_already_asked', 'A refund of this plan is already waiting for approval.'],
  ['refund_changed', 'The amount changed since this was asked for. Reject it and ask again.'],
  ['own_request', 'You asked for this one, so someone else must approve it.'],
  ['fresh_code_required', 'Sign in again with your authenticator code, then approve within 10 minutes.'],
  ['request_not_pending', 'Someone already decided this.'],
];
export function refundProblem(message: string): string {
  const blocked = /refund_blocked: (\w+)/.exec(message)?.[1];
  if (blocked) return BLOCKED_WORDS[blocked] ?? 'This payment cannot be refunded.';
  return PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'Not saved. Try again.';
}
