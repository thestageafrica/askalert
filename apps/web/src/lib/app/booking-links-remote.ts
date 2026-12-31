/**
 * Links between a booking, its lead and the lead's chat channel.
 * The channel is the buyer-and-vendor channel of the request. Opening it never creates a second one.
 * Security: no PII in logs or storage; only ids are handled here.
 */
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';

function remote(client: AskAlertSupabase) {
  return client as unknown as {
    rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  };
}

const linksSchema = z.object({
  request_id: z.string().nullable(),
  lead_id: z.string().nullable(),
  conversation_id: z.string().nullable(),
});
export type BookingLinks = { requestId: string | null; leadId: string | null; conversationId: string | null };

export async function fetchBookingLinks(client: AskAlertSupabase, bookingId: string): Promise<BookingLinks | null> {
  const { data, error } = await remote(client).rpc('booking_links', { p_booking_id: bookingId });
  const parsed = linksSchema.safeParse(data);
  if (error || !parsed.success) return null;
  return { requestId: parsed.data.request_id, leadId: parsed.data.lead_id, conversationId: parsed.data.conversation_id };
}

const chatSchema = z.object({ conversation_id: z.string() });

export async function openBookingChat(client: AskAlertSupabase, bookingId: string): Promise<string | null> {
  const { data, error } = await remote(client).rpc('booking_open_chat', { p_booking_id: bookingId });
  const parsed = chatSchema.safeParse(data);
  return error || !parsed.success ? null : parsed.data.conversation_id;
}

export async function openLeadChat(client: AskAlertSupabase, leadId: string): Promise<string | null> {
  const { data, error } = await remote(client).rpc('vendor_lead_open_chat', { p_lead_id: leadId });
  const parsed = chatSchema.safeParse(data);
  return error || !parsed.success ? null : parsed.data.conversation_id;
}

/** The stage in plain words for chips and cards. */
const STAGE_LABELS: Record<string, string> = {
  request_sent: 'Request sent',
  quotes: 'Quotes',
  vendor_chosen: 'Chosen by the buyer',
  inspection_fee: 'Waiting for the inspection fee',
  pay: 'Waiting for payment',
  visit: 'Visit',
  job_price: 'Job price',
  pay_balance: 'Waiting for the balance',
  service: 'Job in progress',
  done: 'Done',
  cancelled: 'Cancelled',
  expired: 'Expired',
  disputed: 'Under review',
};

export function stageLabel(stage: string | null | undefined): string {
  if (!stage) return 'Booked';
  return STAGE_LABELS[stage] ?? stage.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
}
