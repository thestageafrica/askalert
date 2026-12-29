/** The vendor's earnings: every amount owed or paid, with the job it came from. */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';

const rowSchema = z.object({
  id: z.string(),
  amount_minor: z.number().int(),
  status: z.enum(['pending', 'processing', 'paid', 'failed', 'cancelled']),
  /** A transfer to the vendor's bank was actually sent. */
  sent: z.boolean().optional(),
  split: z.boolean().optional(),
  business_days: z.number().int().optional(),
  bank_reference: z.string().nullable().optional(),
  fee_adjusted: z.boolean().optional(),
  fee_original_minor: z.number().int().nullable().optional(),
  fee_message: z.string().nullable().optional(),
  stage: z.string().nullable(),
  frozen: z.boolean(),
  review_status: z.string().nullable(),
  eligible_at: z.string().nullable(),
  paid_at: z.string().nullable(),
  created_at: z.string(),
  request_id: z.string().nullable(),
  service_name: z.string().nullable(),
  job_title: z.string().nullable(),
  job_ref: z.string().nullable(),
  part_no: z.number().int().optional(),
  part_count: z.number().int().optional(),
  part_name: z.string().nullish(),
  part_pct: z.number().int().nullish(),
  gross_minor: z.number().int().optional(),
  payout_fee_minor: z.number().int().optional(),
  net_minor: z.number().int().optional(),
  fee_estimated: z.boolean().optional(),
  carried_in_minor: z.number().int().optional(),
  below_minimum: z.boolean().optional(),
  sent_with_another: z.boolean().optional(),
});
export type Earning = z.infer<typeof rowSchema>;

export const PAYOUT_FEE_SENTENCE = 'We take a payout fee, the cost of sending money to your bank, from your payout before it reaches you.';

/** What one payout is made of. A payout that went out inside another one carries no fee of its own. */
export function payoutFigures(row: Earning): { grossMinor: number; feeMinor: number; netMinor: number } {
  const grossMinor = row.gross_minor ?? row.amount_minor;
  const feeMinor = row.payout_fee_minor ?? 0;
  return { grossMinor, feeMinor, netMinor: row.net_minor ?? grossMinor - feeMinor };
}

/** What a row adds to a total. Money carried into another payout is already counted there. */
export const countedMinor = (row: Earning): number => (row.sent_with_another ? 0 : payoutFigures(row).netMinor);

export async function listEarnings(client: AskAlertSupabase): Promise<Earning[] | null> {
  const { data, error } = await (client as unknown as SupabaseClient).rpc('vendor_list_earnings');
  const parsed = z.array(rowSchema).safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}

export const FEE_ADJUSTED = 'Payout fee adjusted by AskAlert';
const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });

/** What the vendor is told about a changed fee. The reason for it is never sent to the browser. */
export function feeAdjustedText(row: Earning): string | null {
  if (!row.fee_adjusted) return null;
  const charged = naira.format(payoutFigures(row).feeMinor / 100);
  return row.fee_original_minor == null
    ? `${FEE_ADJUSTED}: fee charged ${charged}.`
    : `${FEE_ADJUSTED}: original fee ${naira.format(row.fee_original_minor / 100)}, fee charged ${charged}.`;
}

export function earningStatus(row: Earning, now: number): string {
  if (row.status === 'paid') {
    // The method only: a vendor is never told which staff member handled it.
    const how = row.split ? 'Paid to your bank' : 'Paid by bank transfer';
    if (!row.paid_at) return how;
    const on = new Date(row.paid_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
    return row.bank_reference ? `${how} on ${on}, reference ${row.bank_reference}` : `${how} on ${on}`;
  }
  if (row.status === 'cancelled') return 'Cancelled';
  if (row.status === 'processing') {
    if (row.sent || row.split) return 'On its way to your bank';
    const days = row.business_days ?? 2;
    return `Approved. AskAlert pays you by bank transfer within ${days} business ${days === 1 ? 'day' : 'days'}.`;
  }
  if (row.status === 'failed') return 'Delayed. Our team is on it';
  if (row.frozen) return 'Paused while an issue is checked';
  if (row.below_minimum) return 'Below the minimum payout';
  if (row.review_status && row.review_status !== 'approved') return 'Being checked by AskAlert';
  if (!row.eligible_at || Date.parse(row.eligible_at) > now) return 'Waiting for the job to finish';
  return 'Ready to be paid';
}

const STAGE_LABEL: Record<string, string> = {
  inspection_fee: 'Visit fee',
  inspection_balance: 'Job balance',
  job_balance: 'Job balance',
  service_payment: 'Job payment',
  change_order: 'Extra work',
};

export function earningStage(stage: string | null): string {
  return (stage && STAGE_LABEL[stage]) || 'Payment';
}

/** Cancelled rows count for nothing. "This month" is what was paid this calendar month in Lagos. */
export function earningTotals(rows: readonly Earning[], now: number): { paidMinor: number; monthMinor: number; waitingMinor: number } {
  const month = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(ms).slice(0, 7);
  const thisMonth = month(now);
  let paidMinor = 0;
  let monthMinor = 0;
  let waitingMinor = 0;
  for (const row of rows) {
    if (row.status === 'paid') {
      paidMinor += countedMinor(row);
      if (row.paid_at && month(Date.parse(row.paid_at)) === thisMonth) monthMinor += countedMinor(row);
    } else if (row.status !== 'cancelled') {
      waitingMinor += countedMinor(row);
    }
  }
  return { paidMinor, monthMinor, waitingMinor };
}
