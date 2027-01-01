import { z } from 'zod';

/** What `admin_refund_queue` returns. */
export const refundQueueSchema = z.object({
  include_processing_fee: z.boolean(),
  /** The last payment that carried a processing fee, for the example next to the setting. */
  example: z.object({ price_minor: z.number(), fee_minor: z.number(), provider_cost_minor: z.number().nullable() }).nullish(),
  check_after_minutes: z.number(),
  // Older databases do not send this, or the three fields of a row that go with it.
  stale_hours: z.number().optional(),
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
      fee_left_out_minor: z.number().optional(),
      approved_at: z.string(),
      state: z.enum(['approved', 'sending']),
      attempt_id: z.string().nullable(),
      sending_since: z.string().nullable(),
      provider_status: z.string().nullable(),
      checked_at: z.string().nullish(),
      last_error: z.string().nullish(),
      stale: z.boolean().optional(),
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

/** The help under "Refund includes the processing fee", with real figures when there is a payment to show. */
export function feeBoxHelp(example: RefundQueue['example'], money: (minor: number) => string): string {
  const about = example ? ` (about ${money(example.provider_cost_minor ?? example.fee_minor)} on a ${money(example.price_minor)} payment)` : '';
  return `When ticked, the buyer also gets the processing fee back and AskAlert absorbs what the payment provider keeps${about}. When not ticked, refunds return the price only. Applies to new payments.`;
}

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

/** Why Flutterwave could not be asked, or what it answered. */
export function checkProblem(reason: string): string {
  // One answer for each way we asked: "number=http_400: Not Found | list=not_in_list".
  const asked = reason.split(' | ').map((part) => /^(number|payment|list)=(.+)$/.exec(part));
  if (asked.every((part) => part !== null)) {
    const how = { number: 'By the refund number', payment: 'By the payment', list: 'In the list of refunds' } as Record<string, string>;
    return asked.map((part) => `${how[part[1]!]}: ${checkProblem(part[2]!)}`).join(' ');
  }
  if (reason === 'not_in_list') return 'not there. Flutterwave gave us a refund number when it was sent, so look in the Flutterwave dashboard before doing anything else.';
  if (reason === 'timeout') return 'Flutterwave did not answer in time.';
  if (reason === 'unreachable') return 'Flutterwave could not be reached.';
  if (reason === 'answer_not_understood') return 'Flutterwave answered in a form we do not know. The answer is in the refund-payment log.';
  if (reason === 'list_not_complete') return 'Flutterwave’s list of refunds could not be read to the end.';
  const [, status = '', said = ''] = /^http_(\d+)(?:: (.*))?$/.exec(reason) ?? [];
  if (!status) return reason;
  const words = status === '401' || status === '403' ? 'Flutterwave refused our key. Check that the key and the mode (test or live) belong together.'
    : status === '404' || /not found/i.test(said) ? 'Flutterwave does not find this refund.' : status === '429' ? 'Flutterwave is limiting us. Wait a minute.'
    : Number(status) >= 500 ? 'Flutterwave has a problem on its side.' : 'Flutterwave refused the question.';
  return `${words} (${status}${said ? `: ${said}` : ''})`;
}

const resultSchema = z.object({ ok: z.boolean().optional(), code: z.string().optional(), state: z.string().optional(), reason: z.string().nullish(), adopted: z.boolean().optional(), provider_status: z.string().optional() });
export type RefundResult = z.infer<typeof resultSchema>;

/** What the function said when it answered with a failure. Null when there was no answer to read. */
export async function failedResult(error: unknown): Promise<RefundResult | null> {
  const context = (error as { context?: unknown } | null)?.context;
  if (!(context instanceof Response)) return null;
  const parsed = resultSchema.safeParse(await context.json().catch(() => null));
  return parsed.success && parsed.data.code ? parsed.data : null;
}

/** The line shown after a button press. */
export function resultWords(result: RefundResult): string {
  if (result.code === 'already_sending') return 'This refund is already being sent.';
  if (result.code === 'nothing_to_send') return 'There is nothing left to send.';
  if (result.code === 'permission_denied') return refundErrorText('permission_denied');
  if (result.code === 'dollar_refund_by_hand') return 'This was paid in dollars. Refund it in the Flutterwave dashboard, then mark it by hand.';
  if (result.code === 'not_recorded') return `Our own database did not record the answer (${result.reason ?? 'unknown'}). Use Check status again.`;
  if (result.code === 'no_clear_answer') return `No clear answer. ${checkProblem(result.reason ?? 'unreachable')} It stays Sending. Use Check status; do not send it another way yet.`;
  if (result.code === 'send_failed') return `Failed: ${failureWords(result.reason ?? '')} It is Approved again.`;
  if (result.code === 'not_found_at_provider') return 'Flutterwave has no record of this refund. It may never have been sent. Check the dashboard too.';
  if (result.code === 'provider_not_ready') return 'The Flutterwave key is not set for this mode. Nothing was asked.';
  if (result.code === 'could_not_check') return `Not checked. ${checkProblem(result.reason ?? '')}`.trim();
  if (result.ok === false || (result.code && !result.state)) return `That did not work (${result.code ?? 'no reason given'}).`;
  if (result.state === 'sent') return 'Sent. The buyer has been told.';
  if (result.state === 'approved') return 'It is Approved again.';
  if (result.adopted) return 'Flutterwave already had this refund. Nothing new was sent.';
  return `Flutterwave has it and has not paid it out yet${result.provider_status ? ` (it says “${result.provider_status}”)` : ''}.`;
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
