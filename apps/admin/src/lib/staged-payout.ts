/** Paying in two parts: what the "Paying in parts" page and the payment page read. The switch itself is under Features. */
import { z } from 'zod';

/** The last three only appear on bookings paid under an older plan. */
const TRIGGERS: Record<string, string> = {
  start: 'When the vendor starts the job',
  done: 'When the job is done',
  buyer_ok: 'When the vendor says it is ready and the buyer agrees',
  after_done: 'Some days after the job is done',
  staff: 'When staff decide',
};
export const triggerName = (t: string | null | undefined): string => TRIGGERS[t ?? ''] ?? 'Not set';

export const stagedPayoutSchema = z.object({
  on: z.boolean(),
  wording_on: z.boolean(),
  fee_pct: z.number().int(),
  max_pct: z.number().int(),
  bookings: z.array(z.object({
    payment_id: z.string(),
    request_ref: z.string().nullable(),
    paid_at: z.string().nullable(),
    start_pct: z.number().int(),
    job_minor: z.number().int(),
    fee_minor: z.number().int(),
    fee_vat_minor: z.number().int(),
    parts: z.array(z.object({ no: z.number().int(), pct: z.number().int().nullable(), trigger: z.string().nullable(), amount_minor: z.number().int(), state: z.string() })),
  })),
});
export type StagedPayout = z.infer<typeof stagedPayoutSchema>;

const PART_STATE: Record<string, string> = {
  waiting: 'Waiting', waiting_answer: 'Waiting for the buyer', due: 'Due', processing: 'Released', paid: 'Paid', paused: 'Paused by a dispute', cancelled: 'Cancelled', failed: 'Failed',
};
export const partStateName = (s: string | null | undefined): string => PART_STATE[s ?? ''] ?? 'Not known';
export const PART_TONE: Record<string, 'success' | 'warning' | 'danger'> = { paid: 'success', due: 'warning', processing: 'warning', paused: 'danger', failed: 'danger' };
