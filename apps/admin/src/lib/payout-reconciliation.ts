import { z } from 'zod';

export const reconStateSchema = z.enum(['difference', 'failed', 'unsettled', 'open', 'matched']);
export type ReconState = z.infer<typeof reconStateSchema>;

export const reconRowSchema = z.object({
  payout_id: z.string(),
  reference: z.string().nullable(),
  booking_id: z.string().nullable(),
  stage: z.string().nullable(),
  method: z.string().nullable(),
  status: z.string(),
  expected_minor: z.number().int(),
  settled_minor: z.number().int().nullable(),
  difference_minor: z.number().int().nullable(),
  state: reconStateSchema,
  attempts: z.number().int().default(0),
  last_error_code: z.string().nullable(),
  released_at: z.string().nullable(),
});
export type ReconRow = z.infer<typeof reconRowSchema>;

export const reconSchema = z.object({
  rows: z.array(reconRowSchema),
  totals: z.object({ expected_minor: z.number(), settled_minor: z.number(), differences: z.number() }),
  settle_after_days: z.number().int().optional(),
});

export const RECON_LABELS: Record<ReconState, string> = {
  difference: 'Different amount',
  failed: 'Transfer failed',
  unsettled: 'Not settled yet',
  open: 'Waiting',
  matched: 'Matched',
};

const day = (ms: number) => new Date(ms).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });

/** One sentence per card: what it is waiting for and who acts. */
export function reconWaiting(row: Pick<ReconRow, 'state' | 'method' | 'released_at'>, settleAfterDays = 3): string {
  const split = row.method !== 'transfer';
  switch (row.state) {
    case 'open': {
      if (!split) return 'Waiting for Flutterwave to confirm the transfer; it is checked automatically and nobody needs to act yet.';
      const due = row.released_at ? day(Date.parse(row.released_at) + settleAfterDays * 86_400_000) : null;
      return `Waiting for the provider statement: the AskAlert owner records the amount, and the box for it appears ${due ? `after ${due}` : `${settleAfterDays} days after release`}.`;
    }
    case 'unsettled':
      return 'The AskAlert owner must act: record the amount on the provider statement, or if the vendor’s share is not there, pay by bank transfer and mark it paid in the release queue.';
    case 'difference':
      return 'The AskAlert owner must act: ask Flutterwave why the amount differs, then record the corrected amount.';
    case 'failed':
      return 'Flutterwave or the vendor’s bank refused it; the AskAlert owner fixes the reason and presses Try again.';
    case 'matched':
      return 'Done: nobody needs to act.';
  }
}

/** A plain reason for a failed send, from the error code the worker stored. */
export function reconProblem(code: string | null): string | null {
  switch (code) {
    case null:
    case '':
      return null;
    case 'no_destination':
      return 'The vendor has no saved transfer account. Ask them to confirm their bank account again.';
    case 'provider_not_configured':
      return 'The provider key is not set.';
    case 'provider_auth':
      return 'The provider refused our key.';
    case 'timeout':
      return 'The provider did not answer in time.';
    default:
      return 'The provider refused the transfer.';
  }
}
