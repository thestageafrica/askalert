/** The vendor's earnings: every amount owed or paid, with the job it came from. */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';

const rowSchema = z.object({
  id: z.string(),
  amount_minor: z.number().int(),
  status: z.enum(['pending', 'processing', 'paid', 'failed', 'cancelled']),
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
});
export type Earning = z.infer<typeof rowSchema>;

export async function listEarnings(client: AskAlertSupabase): Promise<Earning[] | null> {
  const { data, error } = await (client as unknown as SupabaseClient).rpc('vendor_list_earnings');
  const parsed = z.array(rowSchema).safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}

export function earningStatus(row: Earning, now: number): string {
  if (row.status === 'paid') return 'Paid to your bank';
  if (row.status === 'cancelled') return 'Cancelled';
  if (row.status === 'processing') return 'On its way';
  if (row.status === 'failed') return 'Delayed. Our team is on it';
  if (row.frozen) return 'Paused while an issue is checked';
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
      paidMinor += row.amount_minor;
      if (row.paid_at && month(Date.parse(row.paid_at)) === thisMonth) monthMinor += row.amount_minor;
    } else if (row.status !== 'cancelled') {
      waitingMinor += row.amount_minor;
    }
  }
  return { paidMinor, monthMinor, waitingMinor };
}
