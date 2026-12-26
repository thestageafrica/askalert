/** The words of the provider settlements section: what Flutterwave owes AskAlert, payment by payment. */
import { z } from 'zod';

// Whole naira, as formatNairaFromKobo shows it. Kept here so the database scenarios can load this file on its own.
const whole = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 });
const formatNairaFromKobo = (minor: number) => whole.format(minor / 100);

const settlementStateSchema = z.enum(['difference', 'unsettled', 'open', 'matched']);
export type SettlementState = z.infer<typeof settlementStateSchema>;

const vendorPayoutSchema = z.object({
  payout_id: z.string(),
  amount_minor: z.number().int(),
  status: z.string(),
  method: z.enum(['manual', 'automatic']).nullable(),
  paid_at: z.string().nullable(),
  split: z.boolean(),
  waiting_settlement: z.boolean(),
});
export type VendorPayout = z.infer<typeof vendorPayoutSchema>;

const settlementRowSchema = z.object({
  payment_id: z.string(),
  payout_id: z.string(),
  split: z.boolean(),
  by_hand: z.boolean(),
  purpose: z.string(),
  paid_at: z.string().nullable(),
  short_ref: z.string(),
  buyer_paid_minor: z.number().int(),
  fee_minor: z.number().int(),
  cost_minor: z.number().int(),
  expected_minor: z.number().int(),
  settled_minor: z.number().int().nullable(),
  difference_minor: z.number().int().nullable(),
  state: settlementStateSchema,
  payouts: z.array(vendorPayoutSchema),
});
export type SettlementRow = z.infer<typeof settlementRowSchema>;

export const settlementsSchema = z.object({
  rows: z.array(settlementRowSchema),
  totals: z.object({ expected_minor: z.number(), settled_minor: z.number(), differences: z.number() }),
  settle_after_days: z.number().int(),
});

export const SETTLEMENT_LABELS: Record<SettlementState, string> = {
  difference: 'Different amount',
  unsettled: 'Not settled yet',
  open: 'Waiting',
  matched: 'Matched',
};

const PURPOSES: Record<string, string> = {
  booking: 'Booking',
  booking_fee: 'Booking',
  inspection_fee: 'Inspection fee',
  inspection_balance: 'Balance after inspection',
  job_balance: 'Job balance',
  milestone: 'Milestone',
  service_payment: 'Job payment',
  change_order: 'Extra work',
  staged_fee: 'Staged payment fee',
};

const day = (ms: number) => new Date(ms).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

export function settlementTitle(row: Pick<SettlementRow, 'purpose' | 'paid_at' | 'short_ref'>): string {
  const what = PURPOSES[row.purpose] ?? 'Payment';
  return `${what} · ${row.paid_at ? day(Date.parse(row.paid_at)) : 'date not recorded'} · ref ${row.short_ref}`;
}

/** The figures on a card, in order. */
export function settlementLines(row: SettlementRow): ReadonlyArray<readonly [string, string]> {
  const money = (minor: number | null) => (minor === null ? 'Not yet' : formatNairaFromKobo(minor));
  return [
    ['Buyer paid', money(row.buyer_paid_minor)],
    ['Payment processing fee collected', money(row.fee_minor)],
    ['Flutterwave cost', money(row.cost_minor)],
    ['Flutterwave owes AskAlert (Expected)', money(row.expected_minor)],
    ['Settled', money(row.settled_minor)],
    ['Difference', row.difference_minor === null ? '-' : formatNairaFromKobo(row.difference_minor)],
  ];
}

/** One sentence, about Flutterwave’s money only. */
export function settlementSentence(
  row: Pick<SettlementRow, 'state' | 'paid_at' | 'by_hand' | 'expected_minor' | 'settled_minor'>,
  settleAfterDays: number,
): string {
  const due = row.paid_at ? day(Date.parse(row.paid_at) + settleAfterDays * 86_400_000) : null;
  switch (row.state) {
    case 'matched':
      return 'Matched: Flutterwave settled the expected amount.';
    case 'open':
      return row.by_hand
        ? 'Waiting: no Flutterwave settlement is recorded. Recording it is optional for this payment.'
        : `Waiting: Flutterwave has not settled this payment yet${due ? ` (due by ${due})` : ''}.`;
    case 'unsettled':
      return `Not settled yet: Flutterwave was due to settle${due ? ` by ${due}` : ''}. Check the provider statement and record the amount.`;
    case 'difference':
      return `Different amount: Flutterwave settled ${formatNairaFromKobo(row.settled_minor ?? 0)}, not ${formatNairaFromKobo(row.expected_minor)}. Ask Flutterwave why, then record the corrected amount.`;
  }
}

/** The vendor’s side of the payment, in one line. */
export function vendorLine(p: VendorPayout): string {
  const share = `Vendor share ${formatNairaFromKobo(p.amount_minor)}`;
  const on = p.paid_at ? ` on ${day(Date.parse(p.paid_at))}` : '';
  if (p.split) return `${share}: split at payment`;
  if (p.status === 'paid') {
    if (p.method === 'manual') return `${share}: paid by hand${on}`;
    if (p.method === 'automatic') return `${share}: paid by transfer${on}`;
    return `${share}: paid${on}, method not recorded`;
  }
  if (p.status === 'processing') return `${share}: released, not paid yet`;
  if (p.status === 'failed') return `${share}: transfer failed`;
  return `${share}: ${p.waiting_settlement ? 'waiting for settlement' : 'not released yet'}`;
}
