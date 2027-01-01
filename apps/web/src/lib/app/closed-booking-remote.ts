/**
 * The closed-booking answer: who closed it, why, what was paid and refunded (buyer) or owed (vendor),
 * the receipts, the chat rule and the appeal. The server decides all of it; this file only reads it.
 * Security: no PII in logs or storage; only ids and amounts are handled here.
 */
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';

function remote(client: AskAlertSupabase) {
  return client as unknown as {
    rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  };
}

const chatSchema = z.object({
  rule: z.enum(['open', 'free', 'templated', 'read_only', 'locked']),
  can_propose: z.boolean(),
  proposal_sent: z.boolean(),
  can_opt_in: z.boolean(),
  opted_in: z.boolean(),
});

const appealSchema = z.object({
  sent: z.boolean(),
  open: z.boolean(),
  kind: z.enum(['appeal', 'review']),
  available: z.boolean(),
  until: z.string().nullable(),
});

const receiptSchema = z.object({
  payment_id: z.string(),
  receipt_number: z.string().nullable(),
  label: z.string(),
  amount_minor: z.number().int(),
  processing_fee_minor: z.number().int().optional(),
  credit_notes: z.array(z.object({ number: z.string(), amount_minor: z.number().int() })),
});

const buyerMoneySchema = z.object({
  state: z.enum(['no_payment', 'under_review', 'refund_on_its_way', 'refunded_full', 'refunded_part', 'no_refund_due']),
  paid_minor: z.number().int(),
  refunded_minor: z.number().int(),
  /** The refund in words, with the processing fee rule. */
  refund_words: z.string().nullish(),
});

const vendorMoneySchema = z.object({
  state: z.enum(['paid', 'frozen', 'waiting', 'nothing_owed']),
  net_minor: z.number().int(),
});

const baseSchema = z.object({
  closed: z.literal(true),
  cancelled_by: z.enum(['buyer', 'vendor', 'admin']),
  reason: z.string(),
  under_review: z.boolean(),
  decided_at: z.string().nullable(),
  appeal: appealSchema,
  chat: chatSchema,
});

const reopenSchema = z.object({
  request_id: z.string(),
  available: z.boolean(),
  reopened: z.boolean(),
  same_vendor_ok: z.boolean(),
  left_out: z.array(z.object({ vendor_profile_id: z.string(), name: z.string().nullable() })),
});

const closedSchema = z.discriminatedUnion('role', [
  baseSchema.extend({
    role: z.literal('buyer'),
    money: buyerMoneySchema,
    receipts: z.array(receiptSchema),
    reopen: reopenSchema.optional(),
  }),
  baseSchema.extend({ role: z.literal('vendor'), money: vendorMoneySchema }),
]);

export type ClosedBooking = z.infer<typeof closedSchema>;

/** `null` when the booking is still open; `undefined` when it could not be loaded. */
export async function fetchClosedBooking(client: AskAlertSupabase, bookingId: string): Promise<ClosedBooking | null | undefined> {
  const { data, error } = await remote(client).rpc('booking_closure_summary', { p_booking_id: bookingId });
  if (error) return undefined;
  if (data && typeof data === 'object' && (data as { closed?: unknown }).closed === false) return null;
  const parsed = closedSchema.safeParse(data);
  return parsed.success ? parsed.data : undefined;
}

type Done = { ok: true } | { ok: false; error: string };

function reopenError(message: string, fallback: string): string {
  if (/not_reopenable/i.test(message)) return 'This request can no longer be reopened.';
  if (/already_booked/i.test(message)) return 'You already have another booking on this request.';
  if (/vendor_cancelled/i.test(message)) return 'The vendor cancelled, so you cannot book the same vendor again from here.';
  return fallback;
}

export type ReopenResult = { ok: true; state: string; restored: number } | { ok: false; error: string };

/** Find another vendor (or the same one again) on the same request. */
export async function reopenRequest(client: AskAlertSupabase, bookingId: string, sameVendor: boolean): Promise<ReopenResult> {
  const { data, error } = await remote(client).rpc('buyer_reopen_after_close', { p_booking_id: bookingId, p_same_vendor: sameVendor });
  if (error) return { ok: false, error: reopenError(error.message, 'Could not reopen the request. Please try again.') };
  const parsed = z.object({ state: z.string().optional(), restored: z.number().int().optional() }).safeParse(data);
  return { ok: true, state: parsed.success ? (parsed.data.state ?? 'already_open') : 'already_open', restored: parsed.success ? (parsed.data.restored ?? 0) : 0 };
}

export const includeVendorAgain = async (client: AskAlertSupabase, requestId: string, vendorProfileId: string): Promise<Done> => {
  const { error } = await remote(client).rpc('buyer_include_vendor_again', { p_request_id: requestId, p_vendor_profile_id: vendorProfileId });
  return error ? { ok: false, error: reopenError(error.message, 'Could not bring the vendor back. Please try again.') } : { ok: true };
};

export const askMoreVendors = async (client: AskAlertSupabase, requestId: string): Promise<Done> => {
  const { error } = await remote(client).rpc('buyer_request_more_vendors', { p_request_id: requestId });
  return error ? { ok: false, error: reopenError(error.message, 'Could not ask more vendors. Please try again.') } : { ok: true };
};

async function act(client: AskAlertSupabase, name: string, args: Record<string, unknown>, fail: string): Promise<Done> {
  const { error } = await remote(client).rpc(name, args);
  if (!error) return { ok: true };
  if (/already_sent|already_appealed/i.test(error.message)) return { ok: true };
  if (/appeal_closed/i.test(error.message)) return { ok: false, error: 'The 7 days for an appeal have passed.' };
  if (/note_required/i.test(error.message)) return { ok: false, error: 'Please write at least 10 characters.' };
  return { ok: false, error: fail };
}

export const proposeNewTime = (client: AskAlertSupabase, bookingId: string) =>
  act(client, 'booking_propose_new_time', { p_booking_id: bookingId }, 'Could not send the message. Please try again.');

export const setChatFree = (client: AskAlertSupabase, bookingId: string, free: boolean) =>
  act(client, 'booking_set_chat_free', { p_booking_id: bookingId, p_free: free }, 'Could not change the chat. Please try again.');

export const requestAppeal = (client: AskAlertSupabase, bookingId: string, note: string) =>
  act(client, 'booking_request_appeal', { p_booking_id: bookingId, p_note: note }, 'Could not send the appeal. Please try again.');

/** The line a buyer reads about their money. */
export function buyerMoneyLine(money: z.infer<typeof buyerMoneySchema>, format: (minor: number) => string): string {
  switch (money.state) {
    case 'no_payment':
      return 'No payment was taken.';
    case 'under_review':
      return money.refund_words ? `Refund of ${money.refund_words} under review.` : 'Refund under review.';
    case 'refund_on_its_way':
      return money.refund_words ? `Approved. Your refund of ${money.refund_words} is being processed.` : 'Approved. Your refund is being processed.';
    case 'refunded_full':
      return money.refund_words ? `Refunded ${money.refund_words}.` : `Refunded ${format(money.refunded_minor)}.`;
    case 'refunded_part':
      return `Refunded ${money.refund_words ?? format(money.refunded_minor)}. You paid ${format(money.paid_minor)}.`;
    case 'no_refund_due':
      return 'No refund is due for this booking.';
  }
}

/** The line a vendor reads about their own money. */
export function vendorMoneyLine(money: z.infer<typeof vendorMoneySchema>, format: (minor: number) => string): string {
  switch (money.state) {
    case 'paid':
      return `Paid ${format(money.net_minor)}.`;
    case 'frozen':
      return 'Your payout is paused while we review.';
    case 'waiting':
      return `${format(money.net_minor)} is waiting to be paid out.`;
    case 'nothing_owed':
      return 'Nothing is owed for this booking.';
  }
}
