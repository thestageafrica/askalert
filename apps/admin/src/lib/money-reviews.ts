import { moneyProblem } from './money-errors';
import { z } from 'zod';

/** What admin_list_inspection_reviews and admin_list_price_cases return. */
const payoutReviewSchema = z.object({
  id: z.string(),
  booking_id: z.string(),
  amount_minor: z.number().int(),
  status: z.string(),
  note: z.string().nullable().optional(),
  due_at: z.string().nullable().optional(),
  vendor_name: z.string().nullable().optional(),
  checked_in_at: z.string().nullable().optional(),
  code_confirmed: z.boolean(),
  minutes_on_site: z.number().int().nullable().optional(),
  price_sent: z.boolean(),
  chat_flags: z.number().int(),
  prior_bookings: z.number().int(),
  flags: z.array(z.string()),
  /** A visit-only booking: there is no job price to wait for. */
  viewing: z.boolean().optional(),
});
export type PayoutReview = z.infer<typeof payoutReviewSchema>;

const refundRequestSchema = z.object({
  id: z.string(),
  payment_id: z.string().optional(),
  booking_id: z.string().nullable(),
  amount_minor: z.number().int(),
  /** The amount that would be sent, and whether the processing fee is in it. */
  words: z.string().nullish(),
  reason_code: z.string(),
  due_at: z.string(),
  vendor_name: z.string().nullable().optional(),
  checked_in_at: z.string().nullable().optional(),
  code_confirmed: z.boolean(),
  flags: z.array(z.string()),
});
export type RefundRequest = z.infer<typeof refundRequestSchema>;

export const reviewListSchema = z.object({
  payouts: z.array(payoutReviewSchema),
  refunds: z.array(refundRequestSchema),
});
export type ReviewList = z.infer<typeof reviewListSchema>;

export const priceCaseListSchema = z.object({
  cases: z.array(
    z.object({
      id: z.string(),
      booking_id: z.string(),
      reason: z.string(),
      due_at: z.string(),
      vendor_name: z.string().nullable().optional(),
      fee_minor: z.number().int(),
      checked_in_at: z.string().nullable().optional(),
      code_confirmed: z.boolean(),
    }),
  ),
  goodwill: z.array(
    z.object({
      id: z.string(),
      booking_id: z.string(),
      refund_minor: z.number().int(),
      recoverable_minor: z.number().int(),
      vendor_name: z.string().nullable().optional(),
    }),
  ),
  goodwill_this_month_minor: z.number().int(),
});
export type PriceCaseList = z.infer<typeof priceCaseListSchema>;

/** Chat messages that look like a request to pay outside AskAlert (admin_list_payment_flags). */
export const paymentFlagListSchema = z.array(
  z.object({
    id: z.string(),
    created_at: z.string(),
    sender_role: z.string(),
    message: z.string(),
    request_ref: z.string().nullable().optional(),
  }),
);
export type PaymentFlag = z.infer<typeof paymentFlagListSchema>[number];

const FLAG_LABELS: Record<string, string> = {
  repeat_pair_no_job: 'Same buyer and vendor, repeat inspections, no job',
  vendor_low_job_rate: 'Vendor has many inspections and few jobs',
  new_buyer: 'New buyer account',
  new_vendor: 'New vendor account',
  refund_after_checkin: 'Refund asked after a check-in',
};
export const flagLabel = (flag: string): string => FLAG_LABELS[flag] ?? flag.replaceAll('_', ' ');

const PRICE_REASONS: Record<string, string> = {
  no_job_price: 'No job price by the deadline',
  reported_by_buyer: 'Buyer reports no price yet',
  inspection_not_done: 'Buyer says the inspection did not happen',
};
export const priceReasonLabel = (reason: string): string => PRICE_REASONS[reason] ?? reason.replaceAll('_', ' ');

export function isOverdue(dueAt: string | null | undefined, now = Date.now()): boolean {
  return Boolean(dueAt) && new Date(dueAt as string).getTime() <= now;
}

export function reviewError(message: string): string {
  if (message.includes('permission_denied')) return 'Only operations or super admins can decide.';
  if (message.includes('reason_required')) return 'Write a note for the record first.';
  if (/not_pending|not_releasable|not_open/.test(message)) return 'This was already decided. Refresh the list.';
  if (message.includes('booking_moved_on')) return 'The booking moved on. Refresh the list.';
  if (message.includes('nothing_to_refund')) return 'There is nothing left to refund on this booking.';
  return moneyProblem(message).text;
}
