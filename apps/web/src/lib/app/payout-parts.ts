/** Paying the vendor in parts: the check before the invoice, the parts of a running booking, and the vendor's preview. */
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';
import { PAYOUT_PARTS_COPY as COPY, type PayoutTrigger } from '@askalert/core';

const trigger = z.enum(['start', 'buyer_ok', 'done', 'after_done', 'staff']);
const stage = z.object({ name: z.string(), pct: z.number().int(), trigger });
export const planSchema = z.object({ stages: z.array(stage) });
export type PayoutPlan = z.infer<typeof planSchema>;

const checkSchema = z.object({
  price_minor: z.number().int(),
  vat_minor: z.number().int(),
  processing_fee_minor: z.number().int(),
  total_minor: z.number().int(),
  plan: planSchema.extend({ key: z.string(), answer_days: z.number().int(), after_days: z.number().int() }).nullable(),
});
export type PaymentCheck = z.infer<typeof checkSchema>;

const partSchema = stage.extend({
  id: z.string(),
  no: z.number().int(),
  of: z.number().int(),
  state: z.enum(['waiting', 'waiting_answer', 'due', 'processing', 'paid', 'paused', 'cancelled', 'failed']),
  due_at: z.string().nullable(),
  can_agree: z.boolean(),
  can_mark_ready: z.boolean(),
  gross_minor: z.number().int().optional(),
  payout_fee_minor: z.number().int().optional(),
  net_minor: z.number().int().optional(),
});
const partsSchema = z.object({ role: z.enum(['buyer', 'vendor']), answer_days: z.number().int(), after_days: z.number().int(), parts: z.array(partSchema) });
export type PayoutParts = z.infer<typeof partsSchema>;
export type PayoutPart = z.infer<typeof partSchema>;

const previewSchema = z.object({
  plan: z
    .object({ id: z.string(), name: z.string(), parts: z.array(stage.extend({ gross_minor: z.number().int(), fee_minor: z.number().int(), net_minor: z.number().int() })) })
    .nullable(),
  one_payment_fee_minor: z.number().int().optional(),
  choices: z.array(z.object({ id: z.string(), name: z.string() })).nullish(),
});
export type PayoutPreview = z.infer<typeof previewSchema>;

type Rpc = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };
async function read<T>(client: AskAlertSupabase, fn: string, args: Record<string, unknown>, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T | null> {
  const { data, error } = await (client as unknown as Rpc).rpc(fn, args);
  const parsed = schema.safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}
async function run(client: AskAlertSupabase, fn: string, args: Record<string, unknown>): Promise<boolean> {
  const { error } = await (client as unknown as Rpc).rpc(fn, args);
  return !error;
}

/** What the buyer is about to pay. Reads only: nothing is accepted and no invoice is made. */
export const fetchPaymentCheck = (client: AskAlertSupabase, target: { quoteId: string } | { bookingId: string }) =>
  read(client, 'buyer_payment_check', { p_quote_id: 'quoteId' in target ? target.quoteId : null, p_booking_id: 'bookingId' in target ? target.bookingId : null }, checkSchema);
export const confirmPayoutPlan = (client: AskAlertSupabase, bookingId: string, key: string) =>
  run(client, 'buyer_confirm_payout_plan', { p_booking_id: bookingId, p_plan_key: key });
export const fetchPayoutParts = (client: AskAlertSupabase, bookingId: string) => read(client, 'booking_payout_parts', { p_booking_id: bookingId }, partsSchema);
export const agreePart = (client: AskAlertSupabase, partId: string) => run(client, 'buyer_part_ok', { p_payout_id: partId });
export const markPartReady = (client: AskAlertSupabase, partId: string) => run(client, 'vendor_part_ready', { p_payout_id: partId });
export const fetchPayoutPreview = (client: AskAlertSupabase, target: { category: string } | { bookingId: string }, priceMinor: number) =>
  read(client, 'vendor_payout_plan_preview', { p_category: 'category' in target ? target.category : null, p_price_minor: priceMinor, p_booking_id: 'bookingId' in target ? target.bookingId : null }, previewSchema);
export const choosePayoutPlan = (client: AskAlertSupabase, planId: string) => run(client, 'vendor_choose_payout_plan', { p_plan_id: planId });

export function triggerText(t: PayoutTrigger, role: 'buyer' | 'vendor', afterDays?: number): string {
  const text = (role === 'buyer' ? COPY.buyerTrigger : COPY.vendorTrigger)[t];
  return t === 'after_done' && afterDays ? text.replace('Some days', afterDays === 1 ? '1 day' : `${afterDays} days`) : text;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
/** One part's state in plain words, for the side that is reading it. */
export function partStateText(part: PayoutPart, role: 'buyer' | 'vendor', afterDays: number): string {
  switch (part.state) {
    case 'paid':
      return 'Paid';
    case 'processing':
      return 'On its way';
    case 'due':
      return 'Being prepared';
    case 'paused':
      return 'Paused while AskAlert looks into a problem';
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return role === 'vendor' ? 'Did not go through. Check your bank details' : 'Being sorted out';
    case 'waiting_answer':
      return role === 'buyer'
        ? `The vendor says this is ready.${part.due_at ? ` It counts as agreed on ${day(part.due_at)} if you do not answer.` : ''}`
        : `Waiting for the buyer.${part.due_at ? ` It counts as agreed on ${day(part.due_at)}.` : ''}`;
    default:
      return part.due_at ? `Due on ${day(part.due_at)}` : triggerText(part.trigger, role, afterDays);
  }
}
