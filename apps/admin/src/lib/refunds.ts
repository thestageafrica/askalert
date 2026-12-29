import { z } from 'zod';

/** What `admin_refund_queue` returns. */
export const refundQueueSchema = z.object({
  include_processing_fee: z.boolean(),
  check_after_minutes: z.number(),
  count: z.number(),
  oldest_approved_at: z.string().nullable(),
  open: z.array(
    z.object({
      payment_id: z.string(),
      payment_ref: z.string().nullable(),
      amount_minor: z.number(),
      fee_minor: z.number(),
      // Older databases do not send it.
      two_part_minor: z.number().optional(),
      approved_at: z.string(),
      state: z.enum(['approved', 'sending']),
      attempt_id: z.string().nullable(),
      sending_since: z.string().nullable(),
      provider_status: z.string().nullable(),
      can_release: z.boolean().nullable(),
      last_failure: z.string().nullable(),
    }),
  ),
  sent: z.array(
    z.object({
      attempt_id: z.string(),
      payment_ref: z.string().nullable(),
      method: z.enum(['provider', 'manual']),
      amount_minor: z.number(),
      fee_minor: z.number().nullable(),
      provider_fee_kept_minor: z.number().nullable(),
      manual_reference: z.string().nullable(),
      finished_at: z.string(),
    }),
  ),
});

export type RefundQueue = z.infer<typeof refundQueueSchema>;

export function ageWords(since: string, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(since).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / 1440)} days`;
}

const FAILURES: Record<string, string> = {
  provider_not_ready: 'This payment has no Flutterwave transaction number, or the key is not set.',
  provider_failed: 'Flutterwave says the refund failed.',
  could_not_check_provider_before_resending: 'Flutterwave could not be checked for the earlier try, so nothing was sent.',
};

export function failureWords(reason: string): string {
  return FAILURES[reason] ?? reason;
}

/** The line shown after a button press. */
export function resultWords(result: { ok?: boolean; code?: string; state?: string; reason?: string; adopted?: boolean }): string {
  if (result.code === 'already_sending') return 'This refund is already being sent.';
  if (result.code === 'nothing_to_send') return 'There is nothing left to send.';
  if (result.code === 'no_clear_answer') return 'No clear answer from Flutterwave. It stays Sending. Use Check status; do not send it another way yet.';
  if (result.code === 'send_failed') return `Failed: ${failureWords(result.reason ?? '')} It is Approved again.`;
  if (result.code === 'not_found_at_provider') return 'Flutterwave shows no refund for this. Check the dashboard too.';
  if (result.code === 'could_not_check' || result.code === 'provider_not_ready') return 'Could not check with Flutterwave. Try again.';
  if (result.state === 'sent') return 'Sent. The buyer has been told.';
  if (result.state === 'approved') return 'It is Approved again.';
  if (result.adopted) return 'Flutterwave already had this refund. Nothing new was sent.';
  return 'Flutterwave has it and has not paid it out yet.';
}

export function refundErrorText(message: string): string {
  if (message.includes('permission_denied')) return 'Your role cannot do this.';
  if (message.includes('reason_required')) return 'Write a reason of at least 5 characters.';
  if (message.includes('reference_required')) return 'Write the bank or dashboard reference. Never an account number.';
  if (message.includes('send_in_progress')) return 'A send is in progress. Use Check status first.';
  if (message.includes('check_status_first')) return 'Use Check status first, and wait for the waiting time to pass.';
  if (message.includes('nothing_to_send')) return 'There is nothing left to mark.';
  return 'That did not work. Please try again.';
}
