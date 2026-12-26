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
  payment_id: z.string().nullable().optional(),
  method: z.string().nullable().optional(),
  released_at: z.string().nullable().optional(),
  /** A transfer left us, or may have (a timeout). */
  transfer_sent: z.boolean().optional(),
  status_checked_at: z.string().nullable().optional(),
  settlement: z
    .object({ settled_at: z.string().nullable(), settled_by: z.string().nullable(), waiting: z.boolean() })
    .nullable()
    .optional(),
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
  transfers_allowed: z.boolean().optional(),
  status_check_minutes: z.number().int().optional(),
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

/** "Being paid out" only when something was sent. */
export function stateLabel(row: Pick<QueueRow, 'state' | 'transfer_sent'>): string {
  return row.state === 'processing' && !row.transfer_sent ? 'Released, nothing sent' : STATE_LABELS[row.state];
}

export function sinceText(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `since ${minutes} min`;
  if (minutes < 2880) return `since ${Math.floor(minutes / 60)} h`;
  return `since ${Math.floor(minutes / 1440)} days`;
}

/** What a released payout that has not been paid is waiting for, and who has to act. */
export function releasedNote(row: Pick<QueueRow, 'method' | 'transfer_sent'>, transfersAllowed: boolean): string {
  if (row.transfer_sent) return 'Sent to Flutterwave. Waiting for its answer; it is checked automatically.';
  if (row.method !== 'transfer') {
    return 'AskAlert sends nothing for this one. Check the provider statement and record it in Reconciliation, or pay the vendor by bank transfer and mark it paid.';
  }
  return transfersAllowed
    ? 'Not sent yet. It goes to Flutterwave on the next run.'
    : 'Automatic transfer is off, so nothing will be sent. Pay the vendor by bank transfer and mark it paid.';
}

/** Whether the ledger lines add up, shown to the admin before releasing. */
export function ledgerBalanced(row: QueueRow): boolean {
  const debit = row.ledger.reduce((n, l) => n + l.debit_minor, 0);
  const credit = row.ledger.reduce((n, l) => n + l.credit_minor, 0);
  return row.ledger.length > 0 && debit === credit;
}
