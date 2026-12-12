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
  credit_notes: z.array(z.object({ number: z.string(), amount_minor: z.number().int() })),
});

const buyerMoneySchema = z.object({
  state: z.enum(['no_payment', 'under_review', 'refund_on_its_way', 'refunded_full', 'refunded_part', 'no_refund_due']),
  paid_minor: z.number().int(),
  refunded_minor: z.number().int(),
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

const closedSchema = z.discriminatedUnion('role', [
  baseSchema.extend({ role: z.literal('buyer'), money: buyerMoneySchema, receipts: z.array(receiptSchema) }),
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
      return 'Refund under review.';
    case 'refund_on_its_way':
      return 'Your refund is on its way.';
    case 'refunded_full':
      return 'Refunded in full.';
    case 'refunded_part':
      return `Refunded ${format(money.refunded_minor)} of ${format(money.paid_minor)}.`;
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
