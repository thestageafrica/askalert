import { z } from 'zod';
import type { AdminRpcClient } from '@askalert/db';

export const BOOKING_STAGES = [
  'request_sent', 'quotes', 'vendor_chosen', 'inspection_fee', 'visit', 'job_price', 'pay_balance', 'pay',
  'service', 'done', 'cancelled', 'expired', 'disputed',
] as const;

export function stageText(stage: string): string {
  return stage.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
}

const bookingRowSchema = z.object({
  id: z.string(),
  current_stage: z.string(),
  state_version: z.number(),
  category_slug: z.string().nullable().optional(),
  category_name: z.string().nullable().optional(),
  total_minor: z.number().nullable().optional(),
  visit_scheduled_at: z.string().nullable().optional(),
  visit_change_count: z.number().optional(),
  noshow_outcome: z.string().nullable().optional(),
  noshow_review_until: z.string().nullable().optional(),
  disputed: z.boolean().optional(),
  payouts_pending: z.number().optional(),
  payouts_frozen: z.boolean().optional(),
  created_at: z.string(),
});
export type AdminBookingRow = z.infer<typeof bookingRowSchema>;

const listSchema = z.object({ rows: z.array(bookingRowSchema), total: z.number() });

export type BookingListFilters = { stage: string; q: string; from: string; to: string };

export async function fetchAdminBookings(
  client: AdminRpcClient,
  f: BookingListFilters,
): Promise<{ ok: true; rows: AdminBookingRow[]; total: number } | { ok: false; error: string }> {
  const { data, error } = await client.rpc('admin_list_bookings', {
    p_stage: f.stage || null,
    p_search: f.q || null,
    p_from: f.from || null,
    p_to: f.to || null,
    p_limit: 100,
    p_offset: 0,
  });
  const parsed = listSchema.safeParse(data);
  if (error || !parsed.success) return { ok: false, error: 'The bookings could not be loaded.' };
  return { ok: true, rows: parsed.data.rows, total: parsed.data.total };
}

const lineSchema = z.object({ amount_minor: z.number().nullable().optional() }).passthrough();
const detailSchema = z.object({
  booking: bookingRowSchema.partial().extend({ id: z.string(), current_stage: z.string(), created_at: z.string() }).passthrough(),
  timeline: z.array(z.object({ event_key: z.string(), actor_role: z.string(), amount_minor: z.number().nullable().optional(), at: z.string() })),
  payments: z.array(lineSchema.extend({ id: z.string(), purpose: z.string(), status: z.string(), at: z.string() })),
  payouts: z.array(lineSchema.extend({ id: z.string(), stage: z.string().nullable().optional(), status: z.string(), eligible_at: z.string().nullable().optional(), frozen: z.boolean() })),
  refunds: z.array(lineSchema.extend({ id: z.string(), kind: z.string().nullable().optional(), status: z.string(), reason_code: z.string().nullable().optional(), at: z.string() })),
  ledger: z.array(lineSchema.extend({ account: z.string(), direction: z.string(), at: z.string() })),
});
export type AdminBookingDetail = z.infer<typeof detailSchema>;

export async function fetchAdminBooking(
  client: AdminRpcClient,
  id: string,
): Promise<{ ok: true; detail: AdminBookingDetail } | { ok: false; error: string }> {
  const { data, error } = await client.rpc('admin_get_booking', { p_booking_id: id });
  const parsed = detailSchema.safeParse(data);
  if (error || !parsed.success) return { ok: false, error: 'This booking could not be loaded.' };
  return { ok: true, detail: parsed.data };
}

export async function reviewNoShow(
  client: AdminRpcClient,
  id: string,
  decision: 'confirm' | 'refund_buyer',
  note: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await client.rpc('admin_review_noshow', { p_booking_id: id, p_decision: decision, p_note: note });
  if (error) {
    const m = String(error.message ?? '');
    if (m.includes('already_refunded')) return { ok: false, error: 'This booking has already been refunded.' };
    if (m.includes('no_decision_to_review')) return { ok: false, error: 'There is no missed-visit decision to review.' };
    if (m.includes('reason_required')) return { ok: false, error: 'Add a reason first.' };
    if (m.includes('review_window_closed')) return { ok: false, error: 'The review window for this booking has closed.' };
    if (m.includes('not_authorised') || m.includes('permission_denied')) return { ok: false, error: 'You do not have permission to do this.' };
    return { ok: false, error: 'Could not record the decision.' };
  }
  return { ok: true };
}
