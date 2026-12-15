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
});

export const RECON_LABELS: Record<ReconState, string> = {
  difference: 'Different amount',
  failed: 'Transfer failed',
  unsettled: 'Not settled yet',
  open: 'Waiting',
  matched: 'Matched',
};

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
