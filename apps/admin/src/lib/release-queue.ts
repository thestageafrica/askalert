import { z } from 'zod';

export const queueRowSchema = z.object({
  id: z.string(),
  booking_id: z.string().nullable().optional(),
  stage: z.string().nullable().optional(),
  reference: z.string().nullable().optional(),
  amount_minor: z.number().int(),
  gross_minor: z.number().int(),
  payout_fee_minor: z.number().int(),
  net_minor: z.number().int(),
  fee_estimated: z.boolean(),
  carried_in_minor: z.number().int(),
  below_minimum: z.boolean(),
  sent_with_another: z.boolean(),
  status: z.string(),
  frozen: z.boolean(),
  eligible_at: z.string().nullable().optional(),
  paused_until: z.string().nullable().optional(),
  failure_reason: z.string().nullable().optional(),
  vendor_name: z.string().nullable().optional(),
  state: z.enum(['ready', 'waiting', 'frozen', 'paused', 'failed', 'processing', 'paid']),
  ledger: z.array(z.object({
    account: z.string(),
    debit_minor: z.number().int(),
    credit_minor: z.number().int(),
    memo: z.string().nullable().optional(),
  })),
});
export type QueueRow = z.infer<typeof queueRowSchema>;

export const queueSchema = z.object({
  release_mode: z.string().nullable().optional(),
  rows: z.array(queueRowSchema),
});

export const STATE_LABELS: Record<QueueRow['state'], string> = {
  ready: 'Ready to release',
  waiting: 'Waiting for the booking to finish',
  frozen: 'Stopped by a reported issue',
  paused: 'Paused after a bank account change',
  failed: 'Failed',
  processing: 'Being paid out',
  paid: 'Paid',
};

const ACCOUNT_LABELS: Record<string, string> = {
  booking_funds: 'Payment received',
  platform_commission: 'AskAlert commission',
  vat_payable: 'VAT',
  vendor_payable: 'Vendor share',
  processor_fees: 'Processing fee',
};

export function accountLabel(account: string): string {
  return ACCOUNT_LABELS[account] ?? account.replaceAll('_', ' ');
}

/** Whether the ledger lines add up, shown to the admin before releasing. */
export function ledgerBalanced(row: QueueRow): boolean {
  const debit = row.ledger.reduce((n, l) => n + l.debit_minor, 0);
  const credit = row.ledger.reduce((n, l) => n + l.credit_minor, 0);
  return row.ledger.length > 0 && debit === credit;
}
