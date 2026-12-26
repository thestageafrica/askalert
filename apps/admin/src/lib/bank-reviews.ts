import { z } from 'zod';

export const bankReviewRowSchema = z.object({
  id: z.string(),
  status: z.enum(['pending_review', 'approved', 'rejected']),
  bank_name: z.string(),
  last4: z.string(),
  account_name: z.string(),
  match_score: z.number().nullable().optional(),
  created_at: z.string(),
  review_note: z.string().nullable().optional(),
  vendor_name: z.string().nullable().optional(),
  vendor_profile_id: z.string().nullable().optional(),
  verified_name: z.string().nullable().optional(),
  has_account: z.boolean(),
});
export type BankReviewRow = z.infer<typeof bankReviewRowSchema>;
export const bankReviewListSchema = z.array(bankReviewRowSchema);

export const MIN_REASON = 10;

/** The reason is kept on the record, so it must say something. */
export function reasonError(reason: string): string | null {
  return reason.trim().length < MIN_REASON ? `Write a reason of at least ${MIN_REASON} characters.` : null;
}
