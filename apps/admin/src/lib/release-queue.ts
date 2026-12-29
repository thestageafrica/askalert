import { z } from 'zod';

export const queueRowSchema = z.object({
  transfer_block: z.enum(['off', 'bank', 'below_minimum']).nullable().optional(),
  transfer_unconfirmed: z.boolean().optional(),
  id: z.string(),
  booking_id: z.string().nullable().optional(),
  stage: z.string().nullable().optional(),
  /** All the parts together, when the vendor is paid in parts. */
  whole_minor: z.number().int().optional(),
  part_no: z.number().optional(),
  part_count: z.number().optional(),
  part_name: z.string().nullish(),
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
  vendor_profile_id: z.string().nullable().optional(),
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

export const payoutMethodSchema = z.object({
  method: z.enum(['manual', 'automatic']),
  effective: z.enum(['transfer', 'manual']),
  missing: z.array(z.string()),
});
export const routeCountsSchema = z.array(z.object({ day: z.string(), by_transfer: z.number().int(), by_hand: z.number().int() }));

const CONDITIONS: Record<string, string> = {
  transfer_switch: '“Bank transfers to vendors” is off (Payments, Provider settings)',
  hold_confirmed: '“Flutterwave hold confirmed” is not ticked (live mode)',
  legal_opinion: '“Legal opinion on file” is not ticked (live mode)',
};
/** Each missing condition in words. */
export const missingWords = (missing: readonly string[]): string[] => missing.map((m) => CONDITIONS[m] ?? m);

/** Why the automatic button is off for one card, or null when it can be pressed. */
export function transferBlockText(block: string | null | undefined): string | null {
  if (!block) return null;
  if (block === 'off') return 'Bank transfer is not available yet: see “Default payout method” above.';
  if (block === 'bank') return 'Bank transfer needs a verified vendor account.';
  return 'Too small to cover the payout fee and the minimum payout.';
}

export const queueSchema = z.object({
  release_mode: z.string().nullable().optional(),
  transfers_allowed: z.boolean().optional(),
  default_route: z.enum(['transfer', 'manual']).optional(),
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
    return 'Paid by AskAlert, by hand. Nothing is sent automatically: pay the vendor the net amount by bank transfer, then mark it paid.';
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
