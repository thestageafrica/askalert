/** Ivy Club: Import is read in buyer mode and Export in vendor mode. Every figure comes from the server. */
import { countOf } from '@askalert/core';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';
import { linkProblem, rpcAfterLinkCheck } from './link-check';

export type ClubSide = 'import' | 'export';

export const accessSchema = z.object({ import: z.boolean(), export: z.boolean() });

export const clubSchema = z.object({
  side: z.enum(['import', 'export']),
  headline: z.string(),
  intro: z.string(),
  join_fee_minor: z.number().int(),
  joined: z.boolean(),
  level: z.string().nullable(),
  /** Joining takes a one-time code sent on WhatsApp. */
  by_code: z.boolean().default(false),
  code_minutes: z.number().default(15),
  /** The city of the pickup hub, a staff setting. */
  hub: z.string().default('Lagos'),
  /** Export only: the vendor plan that is running now, and whether it counts for Export (it was paid for). */
  plan: z.object({ name: z.string().nullable(), active: z.boolean(), needed: z.boolean(), hidden: z.number().default(0) }).nullish(),
  interest: z.array(z.object({
    role: z.enum(['producer', 'exporter']),
    categories: z.array(z.string()),
    volume_band: z.string(),
    state: z.string(),
    business_name: z.string().nullable(),
    sent_at: z.string().nullish(),
  })),
});
export type Club = z.infer<typeof clubSchema>;

export const joinCodeSchema = z.object({ code: z.string(), expires_at: z.string() });
export type JoinCode = z.infer<typeof joinCodeSchema>;
/** The group link lives in memory only: never in storage, an address of ours, or a log. */
export const groupSchema = z.object({ status: z.enum(['off', 'waiting', 'ready']), link: z.string().startsWith('https://chat.whatsapp.com/').nullable() });
export type ClubGroup = z.infer<typeof groupSchema>;

export const imageSchema = z.object({
  id: z.string(),
  path: z.string().nullable(),
  thumb: z.string().nullable(),
  alt: z.string(),
  cover: z.boolean(),
  status: z.string(),
  reason: z.string().nullable(),
});
export type ClubImage = z.infer<typeof imageSchema>;

const cover = imageSchema.nullish();
const progressSchema = z.object({ units: z.number(), target: z.number(), percent: z.number(), paid: z.boolean() }).nullish();
export type ClubProgress = NonNullable<z.infer<typeof progressSchema>>;
const deadlineSchema = z.object({ at: z.string(), for: z.enum(['payment', 'interest']), seconds_left: z.number() }).nullish();
export type ClubDeadline = NonNullable<z.infer<typeof deadlineSchema>>;
/** Only sent while the price comparison switch is on and its evidence is recent. */
const savingSchema = z.object({ saving_minor: z.number().int(), compared_with: z.string(), checked_on: z.string() }).nullish();
export type ClubSaving = NonNullable<z.infer<typeof savingSchema>>;
const timelineSchema = z.array(z.object({ step: z.string(), state: z.enum(['done', 'next', 'later']), at: z.string().nullable(), expected: z.string().nullable(), note: z.string() }));
export type ClubStep = z.infer<typeof timelineSchema>[number];
const mineSchema = z.object({ units: z.number(), ceiling_minor: z.number().nullable() }).nullish();

export const batchSchema = z.object({
  id: z.string(),
  product_id: z.string(),
  state: z.string(),
  stage: z.string(),
  name: z.string(),
  description: z.string(),
  category: z.string(),
  cover,
  unit_label: z.string(),
  demo: z.boolean(),
  unit_total_minor: z.number().int(),
  progress: progressSchema,
  deadline: deadlineSchema,
  saving: savingSchema,
  wished: z.boolean(),
  mine: mineSchema,
});
export type ClubBatch = z.infer<typeof batchSchema>;

export const openSchema = z.object({
  batches: z.array(batchSchema),
  wishes: z.array(z.object({ product_id: z.string(), name: z.string(), cover })),
  watching: z.boolean(),
  business: z.object({ business_name: z.string(), cac_number: z.string().nullable(), verified: z.boolean() }).nullable(),
});
export type ClubOpen = z.infer<typeof openSchema>;

export const exportListSchema = z.array(z.object({
  product_id: z.string(), name: z.string(), description: z.string(), category: z.string(), cover, wished: z.boolean(),
}));
export type ExportItem = z.infer<typeof exportListSchema>[number];

/** What a buyer sees of Export, on the home screen and in the full list. */
export const showcaseSchema = z.object({
  on: z.boolean(), home: z.boolean(), open: z.boolean(), watching: z.boolean(), total: z.number(), categories: z.array(z.string()),
  items: z.array(z.object({ product_id: z.string(), name: z.string(), category: z.string(), origin_state: z.string().nullable(), min_units: z.number(), unit_label: z.string(), demo: z.boolean(), cover })),
});
export type Showcase = z.infer<typeof showcaseSchema>;

const text = z.string().default('');
export const itemSchema = z.object({
  product_id: z.string(),
  batch_id: z.string().nullable(),
  side: z.enum(['import', 'export']),
  name: z.string(),
  description: z.string(),
  category: z.string(),
  demo: z.boolean(),
  unit_label: z.string(),
  units_per_carton: z.number(),
  min_units: z.number(),
  max_units: z.number(),
  details: z.object({
    about: text,
    specs: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
    supplier_country: text,
    origin_state: text,
    hub_address: text,
    pickup_hours: text,
    checks: z.array(z.string()).default([]),
    if_not_filled: text,
    if_damaged: text,
    faq: z.array(z.object({ q: z.string(), a: z.string() })).default([]),
  }),
  images: z.array(imageSchema),
  variants: z.array(z.object({ id: z.string(), size: z.string(), colour: z.string(), max_per_member: z.number().nullable() })),
  wished: z.boolean(),
  pickup_info: z.string().nullish(),
  /** Whether a refund of an order made now includes the payment processing fee. */
  fee_back: z.boolean().optional(),
  hub: z.string().default('Lagos'),
  state: z.string().optional(),
  stage: z.string().optional(),
  price: z.object({
    unit_minor: z.number().int(), shipping_minor: z.number().int(), duties_minor: z.number().int(), handling_minor: z.number().int(),
    vat_minor: z.number().int(), total_minor: z.number().int(), dollar_rate_minor: z.number().int(), rate_date: z.string(),
  }).nullish(),
  saving: savingSchema,
  progress: progressSchema,
  deadline: deadlineSchema,
  timeline: timelineSchema.nullish(),
  delivery_from: z.string().nullish(),
  delivery_to: z.string().nullish(),
  mine: mineSchema,
});
export type ClubItem = z.infer<typeof itemSchema>;

export const requestsSchema = z.array(z.object({
  id: z.string(), name: z.string(), details: z.string(), quantity: z.number(), budget_minor: z.number().int().nullable(),
  status: z.string(), link_domain: z.string().nullable(), images: z.array(imageSchema), created_at: z.string(),
}));
export type ClubRequest = z.infer<typeof requestsSchema>[number];

export const ordersSchema = z.array(z.object({
  id: z.string(),
  batch_id: z.string(),
  product_id: z.string(),
  name: z.string(),
  option: z.string().nullable(),
  cover,
  units: z.number(),
  total_minor: z.number().int(),
  status: z.string(),
  payment_id: z.string().nullable(),
  /** What a cancellation returns now, and whether the processing fee is in it. */
  refund_words: z.string().nullish(),
  batch_state: z.string(),
  timeline: timelineSchema.nullish(),
  ordered_at: z.string(),
}));
export type ClubOrder = z.infer<typeof ordersSchema>[number];

export const trackingSchema = z.object({
  pickup: z.object({
    code: z.string().nullable(),
    deadline: z.string(),
    collected_at: z.string().nullable(),
    confirmed_at: z.string().nullable(),
    info: z.string(),
  }).nullable(),
  claim: z.object({ id: z.string(), kind: z.string(), status: z.string(), images: z.array(imageSchema) }).nullable(),
  review: z.object({ id: z.string(), rating: z.number(), text: z.string(), images: z.array(imageSchema) }).nullable(),
});
export type Tracking = z.infer<typeof trackingSchema>;

export const reviewsSchema = z.object({
  count: z.number(),
  average_tenths: z.number().nullable(),
  reviews: z.array(z.object({
    id: z.string(), batch_id: z.string(), rating: z.number(), text: z.string(), at: z.string(), mine: z.boolean(), being_checked: z.boolean(), images: z.array(imageSchema),
  })),
});
export type ClubReviews = z.infer<typeof reviewsSchema>;

export const dollarQuoteSchema = z.object({ naira_minor: z.number().int(), usd_cents: z.number().int(), rate_minor: z.number().int(), rate_date: z.string(), chosen: z.boolean() });
export type DollarQuote = z.infer<typeof dollarQuoteSchema>;

export const MILESTONES: Record<string, string> = {
  ordered: 'Ordered from the supplier',
  warehouse: 'At the supplier warehouse',
  consolidated: 'Packed with the shipment',
  shipped: 'Shipped',
  customs: 'In customs',
  arrived_hub: 'Arrived at the {hub} hub',
  ready_for_pickup: 'Ready for pickup',
};

/** What a member sees for each stage of a shipment. */
export const STAGES: Record<string, string> = {
  open: 'Open', filled: 'Full and ordered', in_transit: 'On the way', arrived: 'At the pickup hub', ready: 'Ready for pickup', closed: 'Finished', cancelled: 'Cancelled',
};
export const milestoneName = (step: string, hub: string): string => (MILESTONES[step] ?? step).replace('{hub}', hub);
/** Orders that still need something: to be paid, to arrive or to be collected. */
export const activeOrders = (orders: readonly { status: string }[]): number => orders.filter((o) => o.status === 'reserved' || o.status === 'paid').length;
export const ORDER_STATUS: Record<string, string> = {
  reserved: 'Waiting for payment', paid: 'Paid', released: 'Not paid', refund_due: 'Refund on its way', refunded: 'Refunded', collected: 'Collected',
};
export const REQUEST_STATUS: Record<string, string> = {
  new: 'Received', reviewing: 'We are looking into it', planned: 'Planned for a shipment', declined: 'Not possible for now',
};
export const CLAIM_KIND: Record<string, string> = { damaged: 'Damaged', missing: 'Missing', wrong: 'Wrong item' };
export const CLAIM_STATUS: Record<string, string> = { open: 'We are looking into it', refunded: 'Accepted, refund on its way', replaced: 'Accepted, replaced', rejected: 'Not accepted' };

export const clubDay = (iso: string): string => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
export const dollars = (cents: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
export const itemHref = (id: string, side: ClubSide = 'import'): string => `/${side === 'export' ? 'vendor' : 'app'}/club/item/?id=${encodeURIComponent(id)}`;

/** "2 days 4 hours", "3 hours 12 minutes", "8 minutes 5 seconds". Empty once the time has passed. */
export function countdownText(seconds: number): string {
  if (seconds <= 0) return '';
  const [d, h, m, s] = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  if (d > 0) return `${countOf(d, 'day')} ${countOf(h, 'hour')}`;
  return h > 0 ? `${countOf(h, 'hour')} ${countOf(m, 'minute')}` : `${countOf(m, 'minute')} ${countOf(s, 'second')}`;
}

const MESSAGES: Record<string, string> = {
  insufficient_credits: 'Your credit in this mode is not enough for the joining fee.',
  club_off: 'Ivy Club is not open yet.',
  already_joined: 'You are already a member.',
  join_in_app: 'Joining changed. Refresh the page and try again.',
  join_by_code: 'Joining changed. Refresh the page and try again.',
  payments_closed: 'Payment is not open yet.',
  window_closed: 'This payment window has closed.',
  priority_only: 'The first hours are for members who showed interest. Please try again later.',
  sold_out: 'Not enough units are left.',
  units_invalid: 'That number of units is not allowed.',
  interest_closed: 'Interest is closed for this shipment.',
  rate_limited: 'Too many tries. Please try again later.',
  plan_required: 'Export needs an active vendor plan. Open your plans to choose one.',
  not_a_vendor: 'This page is for vendors. Set up your vendor profile first.',
  consent_required: 'Tick the box so we may contact you.',
  interest_invalid: 'Check the form and try again.',
  claim_closed: 'Claims close 48 hours after pickup.',
  claim_invalid: 'Choose what went wrong and describe it in at least 10 characters.',
  variant_required: 'Choose an option first.',
  variant_limit: 'That is more of this option than one member can order.',
  item_not_found: 'This shipment is not available.',
  order_not_found: 'That order was not found.',
  link_invalid: 'Use a full web address that starts with https://.',
  request_invalid: 'Check the product name and quantity.',
  review_closed: 'Reviews are open to members who collected an order, for a limited time.',
  review_invalid: 'Choose 1 to 5 stars. The text may be too long.',
  photo_limit: 'That is the most pictures you can add here.',
  photo_type: 'Use JPEG, PNG or WebP pictures only.',
  photo_rate_limited: 'Too many pictures in the last hour. Please try again later.',
  photo_missing_file: 'The picture did not arrive. Please try again.',
  dollar_off: 'Paying in dollars is not open.',
  rate_too_old: 'The exchange rate is being updated. Pay in naira or try again later.',
  cancel_needs_staff: 'Please contact support to change this order.',
};

export const clubMessage = (raw: string): string =>
  Object.entries(MESSAGES).find(([code]) => raw.includes(code))?.[1] ?? 'That did not work. Please try again.';

export async function clubCall(fn: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: string | null }> {
  const client = authClient();
  if (!client) return { data: null, error: 'Connect your account to continue.' };
  const res = await rpcAfterLinkCheck(client, fn, args);
  return { data: res.data, error: res.error ? (linkProblem(res.error.message)?.text ?? clubMessage(res.error.message)) : null };
}

/** Like clubRead, but tells "could not load" apart from "nothing there". */
export async function clubLoad<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, fn: string, args: Record<string, unknown> = {}): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await clubCall(fn, args);
  if (error) return { data: null, error };
  const parsed = schema.safeParse(data);
  return parsed.success ? { data: parsed.data, error: null } : { data: null, error: clubMessage('') };
}

export async function clubRead<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, fn: string, args: Record<string, unknown> = {}): Promise<T | null> {
  return (await clubLoad(schema, fn, args)).data;
}
