/** Paying in two parts: the check before the invoice, the buyer's choice, and the parts of a running booking. */
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';
import { PAYOUT_PARTS_COPY as COPY, type PayoutTrigger } from '@askalert/core';
import { rpcAfterLinkCheck } from './link-check';

const trigger = z.enum(['start', 'buyer_ok', 'done', 'after_done', 'staff']);
const stage = z.object({ name: z.string(), pct: z.number().int(), trigger });
/** start_minor and later_minor are there for a split; an invoice from an older plan has the stages only. */
export const planSchema = z.object({ stages: z.array(stage), start_minor: z.number().int().optional(), later_minor: z.number().int().optional() });
export type PayoutPlan = z.infer<typeof planSchema>;

const checkSchema = z.object({
  price_minor: z.number().int(),
  vat_minor: z.number().int(),
  processing_fee_minor: z.number().int(),
  /** What happens to that fee on a refund, by the rule a payment made now would save. */
  processing_refund_line: z.string().nullish(),
  total_minor: z.number().int(),
  /** Null when paying in two parts is not offered for this payment. */
  split: z.object({ max_pct: z.number().int(), start_pct: z.number().int(), fee_minor: z.number().int(), fee_vat_minor: z.number().int() }).nullish(),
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
  /** The share of the job price this part stands for. */
  job_minor: z.number().int().nullish(),
  gross_minor: z.number().int().optional(),
  payout_fee_minor: z.number().int().optional(),
  net_minor: z.number().int().optional(),
});
const partsSchema = z.object({ role: z.enum(['buyer', 'vendor']), answer_days: z.number().int(), after_days: z.number().int(), parts: z.array(partSchema) });
export type PayoutParts = z.infer<typeof partsSchema>;
export type PayoutPart = z.infer<typeof partSchema>;

/** The two amounts for a price. Part 1 rounds down to a whole kobo and part 2 is the rest, as on the server. */
export function splitAmounts(priceMinor: number, startPct: number): { startMinor: number; laterMinor: number } {
  const startMinor = Math.floor((priceMinor * startPct) / 100);
  return { startMinor, laterMinor: priceMinor - startMinor };
}
/** What was typed or pressed, as a whole percentage inside the limits. */
export const readPct = (value: string | number, max: number): number => {
  const n = typeof value === 'number' ? value : Number(value.replace(/\D/g, '').slice(0, 3));
  return Math.min(Math.max(Math.trunc(n) || 0, 0), Math.min(max, 100));
};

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
export const fetchPaymentCheck = (client: AskAlertSupabase, target: { quoteId: string } | { bookingId: string }, startPct = 0) =>
  read(client, 'buyer_payment_check', {
    p_quote_id: 'quoteId' in target ? target.quoteId : null,
    p_booking_id: 'bookingId' in target ? target.bookingId : null,
    // Left out at zero, so the call also works before migration 498 is applied.
    ...(startPct > 0 ? { p_start_pct: startPct } : {}),
  }, checkSchema);
/** Null when the choice is kept, else why not. */
export const chooseSplit = async (client: AskAlertSupabase, bookingId: string, startPct: number): Promise<string | null> =>
  (await rpcAfterLinkCheck(client, 'buyer_choose_split', { p_booking_id: bookingId, p_start_pct: startPct })).error?.message ?? null;
export const fetchPayoutParts = (client: AskAlertSupabase, bookingId: string) => read(client, 'booking_payout_parts', { p_booking_id: bookingId }, partsSchema);
export const agreePart = (client: AskAlertSupabase, partId: string) => run(client, 'buyer_part_ok', { p_payout_id: partId });
export const markPartReady = (client: AskAlertSupabase, partId: string) => run(client, 'vendor_part_ready', { p_payout_id: partId });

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
