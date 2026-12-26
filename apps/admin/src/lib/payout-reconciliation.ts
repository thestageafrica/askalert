import { z } from 'zod';

export const reconStateSchema = z.enum(['difference', 'failed', 'unsettled', 'open', 'matched', 'paid_by_hand']);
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
  /** True only when the checkout asked Flutterwave to split the payment. */
  split: z.boolean().optional(),
  payment_id: z.string().nullable().optional(),
  money_in_at: z.string().nullable().optional(),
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
  paid_by_hand: 'Paid by hand: nobody needs to act',
};

const day = (ms: number) => new Date(ms).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });

/** How the vendor is paid, in words. Only a payment that really carries a split is called one. */
export function reconRoute(row: Pick<ReconRow, 'split' | 'method' | 'status'>): string {
  if (row.split) return 'Split at payment';
  if (row.status === 'pending') return 'Paid by AskAlert · not released yet';
  return `Paid by AskAlert · ${row.method === 'transfer' ? 'by transfer' : 'by hand'}`;
}

/** One sentence per card: what it is waiting for and who acts. */
export function reconWaiting(
  row: Pick<ReconRow, 'state' | 'split' | 'status' | 'money_in_at' | 'released_at'>,
  settleAfterDays = 3,
): string {
  if (row.state === 'failed') return 'Flutterwave or the vendor’s bank refused it; the AskAlert owner fixes the reason and presses Try again.';
  const from = row.split ? row.released_at : row.money_in_at;
  const due = from ? day(Date.parse(from) + settleAfterDays * 86_400_000) : null;
  const vendor = row.split ? '' : row.status === 'paid' ? ' The vendor has been paid.' : ' The vendor is paid separately, in the release queue.';
  switch (row.state) {
    case 'open':
      return `Waiting for Flutterwave to settle this payment to AskAlert${due ? ` (expected by ${due})` : ''}; nobody needs to act yet.${vendor}`;
    case 'unsettled':
      return `The AskAlert owner must act: find this payment on the provider statement and record the amount, or ask Flutterwave where it is.${vendor}`;
    case 'difference':
      return `The AskAlert owner must act: ask Flutterwave why the amount differs, then record the corrected amount.${vendor}`;
    case 'paid_by_hand':
      return 'AskAlert paid the vendor by hand. No provider settlement is recorded for this payment.';
    case 'matched':
      return `The provider money is accounted for.${vendor}`;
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
