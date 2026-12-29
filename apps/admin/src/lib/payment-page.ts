import { z } from 'zod';

const text = z.string().nullable();
const minor = z.number().nullable();

export const paymentRowSchema = z.object({
  id: z.string(),
  reference: z.string(),
  purpose: z.string(),
  status: z.string(),
  amount_minor: z.number(),
  total_minor: z.number(),
  currency: z.string(),
  provider: z.string(),
  tx_ref: text,
  failed_reason: text,
  created_at: z.string(),
  paid_at: text,
  invoice_number: text,
  buyer_name: text,
  vendor_name: text,
  buyer_user_id: text.optional(),
  vendor_profile_id: text.optional(),
  request_ref: text,
});
export type PaymentRow = z.infer<typeof paymentRowSchema>;

export const searchSchema = z.object({ total: z.number(), rows: z.array(paymentRowSchema) });
export const linksSchema = z.record(z.array(paymentRowSchema));

export const paymentPageSchema = z.object({
  header: paymentRowSchema.extend({ verified_at: text }),
  money: z.object({
    price_minor: z.number(),
    vat_minor: minor,
    processing_fee_minor: z.number(),
    fixed_fee_minor: z.number(),
    rounding_minor: z.number(),
    total_minor: z.number(),
    provider_cost_minor: minor,
    cost_source: text,
    observed_rate_pct: z.number().nullable(),
    expected_settlement_minor: minor,
    settled_minor: minor,
    settled_at: text,
    settled_by: text,
    difference_minor: minor,
    commission_minor: minor,
    vendor_share_minor: minor,
    payout_fee_minor: minor,
    net_to_vendor_minor: minor,
    ledger: z.array(z.object({ account: z.string(), debit_minor: minor, credit_minor: minor, memo: text, at: z.string() })),
    documents: z.array(z.object({ kind: z.string(), number: z.string() })),
  }),
  people: z.object({
    buyer: z.object({ user_id: z.string(), name: z.string(), code: z.string() }).nullable(),
    vendor: z.object({ id: z.string(), name: text, code: z.string() }).nullable(),
    request: z.object({ id: z.string(), ref: z.string() }).nullable(),
    booking: z.object({ id: z.string(), code: z.string(), status: z.string() }).nullable(),
    visit: z.object({ id: z.string(), code: z.string(), state: z.string() }).nullable(),
    lead: z.object({ ref: text }).nullable(),
    quote: z.object({ version: z.number(), status: z.string(), amount_minor: minor }).nullable(),
    conversation_id: text,
  }),
  payouts: z.array(
    z.object({
      id: z.string(),
      status: z.string(),
      stage: text,
      method: text,
      handled_by: text,
      reference: text,
      amount_minor: z.number(),
      paid_at: text,
      released_at: text,
      part_no: z.number().optional(),
      part_count: z.number().optional(),
      part_name: text.optional(),
      part_pct: z.number().nullish(),
      part_trigger: text.optional(),
      part_state: z.string().optional(),
      due_at: text.optional(),
      figures: z.object({ payout_fee_minor: z.number(), net_minor: z.number() }).nullish(),
      waiting_second_person: z.boolean().optional(),
    }),
  ),
  refunds: z.array(
    z.object({
      id: z.string(),
      covers: text,
      status: z.string(),
      amount_minor: z.number(),
      reason_code: text,
      approved_at: z.string(),
      approved_by: z.string(),
    }),
  ),
  provider: z.object({
    reference: text,
    tx_ref: text,
    status: text,
    events: z.array(z.object({ type: z.string(), at: z.string(), failed: z.boolean() })),
    attempts: z.array(z.object({ status: z.string(), at: z.string() })),
    failure: text,
  }),
  timeline: z.array(z.object({ step: z.string(), at: z.string(), by: text })),
  flags: z.object({
    fee_shortfall_minor: z.number(),
    excess_minor: z.number(),
    variance_minor: z.number(),
    negative_margin: z.boolean(),
    open_dispute: z.boolean(),
    report: z.boolean(),
    chat_held: z.boolean(),
  }),
  audit: z.array(z.object({ action: z.string(), at: z.string(), by: text })),
});
export type PaymentPage = z.infer<typeof paymentPageSchema>;

/** The page loads in five calls (admin_payment_<name>), so a slow one does not stop the rest. */
export const paymentSections = [
  { name: 'summary', schema: paymentPageSchema.pick({ header: true, people: true, flags: true }) },
  { name: 'money', schema: paymentPageSchema.pick({ money: true }) },
  { name: 'payouts', schema: paymentPageSchema.pick({ payouts: true }) },
  { name: 'refunds', schema: paymentPageSchema.pick({ refunds: true }) },
  { name: 'history', schema: paymentPageSchema.pick({ provider: true, timeline: true, audit: true }) },
] as const;
export type SectionName = (typeof paymentSections)[number]['name'];
export type SectionData<N extends SectionName> = z.infer<Extract<(typeof paymentSections)[number], { name: N }>['schema']>;
