/** Ivy Club: Import is read in buyer mode and Export in vendor mode. Every figure comes from the server. */
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

export type ClubSide = 'import' | 'export';

export const accessSchema = z.object({ import: z.boolean(), export: z.boolean() });

export const clubSchema = z.object({
  side: z.enum(['import', 'export']),
  headline: z.string(),
  intro: z.string(),
  join_fee_minor: z.number().int(),
  joined: z.boolean(),
  level: z.string().nullable(),
  interest: z.array(z.object({
    role: z.enum(['producer', 'exporter']),
    categories: z.array(z.string()),
    volume_band: z.string(),
    state: z.string(),
    business_name: z.string().nullable(),
  })),
});
export type Club = z.infer<typeof clubSchema>;

export const batchSchema = z.object({
  id: z.string(),
  state: z.string(),
  name: z.string(),
  description: z.string(),
  category: z.string(),
  image_url: z.string().nullable(),
  unit_label: z.string(),
  units_per_carton: z.number(),
  demo: z.boolean(),
  min_units: z.number(),
  max_units: z.number(),
  unit_minor: z.number().int(),
  vat_minor: z.number().int(),
  unit_total_minor: z.number().int(),
  closes_at: z.string().nullable(),
  window_ends_at: z.string().nullable(),
  delivery_from: z.string().nullable(),
  delivery_to: z.string().nullable(),
  interested: z.number().nullable(),
  mine: z.object({ units: z.number(), ceiling_minor: z.number().nullable() }).nullable(),
});
export type ClubBatch = z.infer<typeof batchSchema>;

export const openSchema = z.object({
  batches: z.array(batchSchema),
  watching: z.boolean(),
  requests: z.array(z.object({ name: z.string(), quantity: z.number(), status: z.string() })),
  business: z.object({ business_name: z.string(), cac_number: z.string().nullable(), verified: z.boolean() }).nullable(),
});
export type ClubOpen = z.infer<typeof openSchema>;

export const ordersSchema = z.array(z.object({
  id: z.string(),
  batch_id: z.string(),
  name: z.string(),
  units: z.number(),
  total_minor: z.number().int(),
  status: z.string(),
  payment_id: z.string().nullable(),
  batch_state: z.string(),
}));
export type ClubOrder = z.infer<typeof ordersSchema>[number];

export const trackingSchema = z.object({
  delivery_from: z.string().nullable(),
  delivery_to: z.string().nullable(),
  milestones: z.array(z.object({ milestone: z.string(), note: z.string(), at: z.string() })),
  pickup: z.object({
    code: z.string().nullable(),
    deadline: z.string(),
    collected_at: z.string().nullable(),
    confirmed_at: z.string().nullable(),
    info: z.string(),
  }).nullable(),
  claim: z.object({ kind: z.string(), status: z.string() }).nullable(),
});
export type Tracking = z.infer<typeof trackingSchema>;

export const MILESTONES: Record<string, string> = {
  ordered: 'Ordered from the supplier',
  warehouse: 'At the supplier warehouse',
  consolidated: 'Packed with the shipment',
  shipped: 'Shipped',
  customs: 'In customs',
  arrived_hub: 'Arrived at the Lagos hub',
  ready_for_pickup: 'Ready for pickup',
};

const MESSAGES: Record<string, string> = {
  insufficient_credits: 'Your credit in this mode is not enough for the joining fee.',
  club_off: 'Ivy Club is not open yet.',
  payments_closed: 'Payment is not open yet.',
  window_closed: 'This payment window has closed.',
  priority_only: 'The first hours are for members who showed interest. Please try again later.',
  sold_out: 'Not enough units are left.',
  units_invalid: 'That number of units is not allowed.',
  interest_closed: 'Interest is closed for this shipment.',
  rate_limited: 'Too many changes. Please try again later.',
  consent_required: 'Tick the box so we may contact you.',
  interest_invalid: 'Check the form and try again.',
  claim_closed: 'Claims close 48 hours after pickup.',
  cancel_needs_staff: 'Please contact support to change this order.',
};

export const clubMessage = (raw: string): string =>
  Object.entries(MESSAGES).find(([code]) => raw.includes(code))?.[1] ?? 'That did not work. Please try again.';

export async function clubCall(fn: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: string | null }> {
  const client = authClient();
  if (!client) return { data: null, error: 'Connect your account to continue.' };
  const res = await (client as unknown as { rpc: (n: string, p: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> }).rpc(fn, args);
  return { data: res.data, error: res.error ? clubMessage(res.error.message) : null };
}

export async function clubRead<T>(schema: z.ZodType<T>, fn: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const { data, error } = await clubCall(fn, args);
  const parsed = schema.safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}
