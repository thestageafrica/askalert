import { z } from 'zod';
import { csvCell } from './payout-handling';
import { formatNairaFromKobo } from './format-naira';

export const overviewSchema = z.object({
  headline: z.string(),
  intro: z.string(),
  join_fee_minor: z.number().int(),
  members: z.number().int(),
  testers: z.number().int(),
  /** Import only, and only for the roles that may change them. */
  waiting_for_link: z.number().default(0),
  pickup_info: z.string().nullish(),
  /** The city of the pickup hub, in the texts members read. */
  hub: z.string().default('Lagos'),
  /** True when the caller may open the list of people who asked about Export. */
  export_list: z.boolean().default(false),
  refund_reserve_pct: z.coerce.number().nullish(),
  export_interest: z.array(z.object({ role: z.string(), category: z.string(), state: z.string(), people: z.number().int() })),
});
export type ClubOverview = z.infer<typeof overviewSchema>;

export const imageSchema = z.object({
  id: z.string(), path: z.string().nullable(), thumb: z.string().nullable(), alt: z.string(), cover: z.boolean(), status: z.string(), reason: z.string().nullable(),
});
export type ClubImage = z.infer<typeof imageSchema>;

const text = z.string().default('');
export const detailsSchema = z.object({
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
  expected: z.record(z.string()).default({}),
});
export type ClubDetails = z.infer<typeof detailsSchema>;

export const batchSchema = z.object({
  id: z.string(),
  product_id: z.string(),
  product_name: z.string(),
  state: z.string(),
  stage: z.string(),
  hidden: z.boolean(),
  target_units: z.number(),
  paid_units: z.number(),
  unit_total_minor: z.number().nullable(),
  gate_multiple: z.coerce.number(),
  window_hours: z.number(),
  priority_hours: z.number(),
  interest_closes_at: z.string().nullable(),
  window_ends_at: z.string().nullable(),
  window_ended: z.boolean().nullable(),
  next_step: z.string().nullable(),
  supplier_confirmed: z.boolean(),
  show_interest_count: z.boolean(),
  delivery_from: z.string().nullable(),
  delivery_to: z.string().nullable(),
  details: detailsSchema,
  // Super admin and finance only.
  cost: z.object({
    product_usd_cents: z.number(), shipping_usd_cents: z.number(), duty_usd_cents: z.number(), handling_usd_cents: z.number(), local_minor: z.number(), fee_minor: z.number(),
  }).optional(),
  rate_kobo_per_usd: z.number().optional(),
  rate_source: z.string().optional(),
  fx_buffer_pct: z.coerce.number().optional(),
});
export type ClubBatch = z.infer<typeof batchSchema>;

export const batchesSchema = z.object({
  money: z.boolean(),
  suppliers: z.array(z.object({ id: z.string(), name: z.string(), notes: z.string().nullish() })),
  products: z.array(z.object({
    id: z.string(), name: z.string(), side: z.enum(['import', 'export']), category: z.string(), published: z.boolean(), demo: z.boolean(), cover: imageSchema.nullish(), images: z.number(),
  })),
  batches: z.array(batchSchema),
});
export type ClubBatches = z.infer<typeof batchesSchema>;

export const editorSchema = z.object({
  product: z.object({
    id: z.string(), name: z.string(), description: z.string(), category: z.string(), unit_label: z.string(), units_per_carton: z.number(), min_units: z.number(), max_units: z.number(),
    published: z.boolean(), side: z.enum(['import', 'export']), supplier_id: z.string().nullish(), details: detailsSchema,
  }),
  images: z.array(imageSchema),
  variants: z.array(z.object({ id: z.string(), size: z.string(), colour: z.string(), max_per_member: z.number().nullable() })),
  claim: z.object({ compare_minor: z.number(), compared_with: z.string(), evidence_note: z.string(), evidence_date: z.string() }).nullish(),
});
export type ClubEditor = z.infer<typeof editorSchema>;

export const listSchema = z.object({ total: z.number(), page_size: z.number(), rows: z.array(z.record(z.unknown())) });
export type ClubList = z.infer<typeof listSchema>;

export const uncollectedSchema = z.object({
  since: z.string(), days: z.number(), contacts: z.number(), contacted_at: z.string().optional(), note: z.string().optional(), fee_minor: z.number().optional(),
});

export const requestsSchema = z.array(z.object({
  id: z.string(), name: z.string(), details: z.string(), quantity: z.number(), status: z.string(), link_url: z.string().nullable(), link_domain: z.string().nullable(), images: z.array(imageSchema), created_at: z.string(),
}));
export const reviewsSchema = z.array(z.object({ id: z.string(), product: z.string(), rating: z.number(), text: z.string(), hidden: z.boolean(), at: z.string(), images: z.array(imageSchema) }));
export const claimsSchema = z.array(z.object({ id: z.string(), kind: z.string(), details: z.string(), status: z.string(), images: z.array(imageSchema), created_at: z.string() }));

/** Whole naira typed by a person, as kobo. Null when it is not a whole number. */
export function nairaToKobo(text: string): number | null {
  const n = Number(text.replaceAll(',', '').trim());
  return text.trim() !== '' && Number.isInteger(n) && n >= 0 ? n * 100 : null;
}

/** Dollars with up to two decimals, as cents. */
export function dollarsToCents(text: string): number | null {
  return /^\d{1,7}(\.\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text) * 100) : null;
}

export const STEP_NAMES: Record<string, string> = {
  ordered: 'Ordered from the supplier', warehouse: 'At the supplier warehouse', consolidated: 'Packed with the shipment', shipped: 'Shipped', customs: 'In customs', arrived_hub: 'Arrived at the pickup hub', ready_for_pickup: 'Ready for pickup',
};
export const STATE_NAMES: Record<string, string> = {
  DRAFT: 'Draft', INTEREST: 'Open for interest', GATE_READY: 'Enough interest', PAYMENT_OPEN: 'Payment open', UNDER_TARGET: 'Below target', LOCKED: 'Filled', ORDERED: 'Ordered', IN_TRANSIT: 'In transit', ARRIVED_HUB: 'Arrived',
  READY: 'Ready for pickup', COMPLETED: 'Closed', CANCELLED: 'Cancelled', REFUNDING: 'Cancelled, refunding', REFUNDED: 'Cancelled, refunded',
};

const ERRORS: [RegExp, string][] = [
  [/restricted_item/, 'The text names something the club may not sell.'],
  [/wording_refused/, 'The text uses wording that is not allowed, such as a price comparison or a promise about money. Reword it.'],
  [/details_too_long/, 'One of the longer texts is over its limit. Shorten it.'],
  [/details_invalid/, 'Check the dates.'],
  [/variants_invalid/, 'Check the options: each needs a size or a colour, and a limit of 1 or more. At most 40.'],
  [/product_invalid/, 'Check the name, category and unit limits.'],
  [/batch_invalid/, 'Check the target, hours and dates.'],
  [/batch_locked/, 'This can no longer be changed at this stage.'],
  [/export_not_sold/, 'Export products cannot have a shipment yet.'],
  [/product_not_published/, 'Publish the product first.'],
  [/window_still_open/, 'Close the payment window first.'],
  [/evidence_required/, 'Give the price, what it was compared with, a note of at least 10 characters, and a date that is not in the future.'],
  [/note_required/, 'Write a short note first.'],
  [/contacted_today/, 'The member was already contacted. You can do this once a day.'],
  [/case_not_open/, 'This case is already settled. Refresh the list.'],
  [/policy_off/, 'The uncollected goods switch is off.'],
  [/days_invalid/, 'Use between 1 and 90 days.'],
  [/export_notice_off/, 'The switch for this message is off.'],
  [/count_changed/, 'The number changed since you opened this. Look at it again, then send.'],
  [/plan_required/, 'This vendor has no paid plan running now, so their Export product cannot be shown.'],
  [/not_staff/, 'That person is not active staff.'],
  [/hub_invalid/, 'Use the name of a city: letters, spaces and dashes only, 2 to 40.'],
  [/reason_required/, 'Write a reason of at least 5 characters.'],
  [/group_link_invalid/, 'Use a WhatsApp group invite link that starts with https://chat.whatsapp.com/.'],
  [/group_invalid/, 'Check the name and notes. The link itself must not be in them.'],
  [/rule_refused/, 'That is not possible here: the window can be extended once, and the other choices need at least one paid unit.'],
  [/transition_refused/, 'That change is not possible from here. Refresh and try again.'],
  [/photo_limit/, 'That is the most pictures this can have.'],
  [/photo_type/, 'Use JPEG, PNG or WebP pictures.'],
  [/scanner_off/, 'The picture scanner is not connected, so pictures cannot be approved.'],
  [/permission_denied|42501/, 'Your admin role cannot do this.'],
  [/_not_found/, 'That record was not found. Refresh and try again.'],
];
export const clubError = (raw: string): string => ERRORS.find(([code]) => code.test(raw))?.[1] ?? 'That did not work. Please try again.';

/** The rows of a list as a spreadsheet file. Money is written in naira; nothing is added to what the server sent. */
export function clubCsv(kind: 'orders' | 'members', rows: ClubList['rows']): string {
  const columns: [string, string][] = kind === 'orders'
    ? [['id', 'Order'], ['product', 'Product'], ['option', 'Option'], ['units', 'Units'], ['status', 'Status'], ['ordered_at', 'Ordered'], ['paid_at', 'Paid'], ['collected_at', 'Collected'], ['uncollected', 'Days past the last day'], ['total_minor', 'Total'], ['payment_id', 'Payment']]
    : [['member_code', 'Membership ID'], ['user_code', 'User ID'], ['user_id', 'Account'], ['side', 'Side'], ['level', 'Level'], ['joined_at', 'Joined'], ['orders', 'Paid orders']];
  const used = columns.filter(([key]) => rows.some((r) => r[key] !== undefined && r[key] !== null));
  const cell = (key: string, value: unknown) => csvCell(value === undefined || value === null ? '' : key === 'total_minor' ? formatNairaFromKobo(Number(value)) : key === 'uncollected' ? String(uncollectedSchema.safeParse(value).data?.days ?? '') : String(value));
  return [used.map(([, name]) => csvCell(name)).join(','), ...rows.map((r) => used.map(([key]) => cell(key, r[key])).join(','))].join('\r\n');
}

/** Moves one item of a list to another place. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from === to || !(from in next) || to < 0 || to >= next.length) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const groupsSchema = z.object({
  groups: z.array(z.object({ id: z.string(), label: z.string(), status: z.enum(['active', 'full', 'retired']), notes: z.string(), created_at: z.string(), masked: z.string(), members: z.number() })),
  joined: z.number(),
  given: z.number(),
  waiting: z.number(),
  left: z.array(z.object({ id: z.string(), code: z.string().nullable(), left_at: z.string(), group: z.string().nullable() })),
});
export type ClubGroups = z.infer<typeof groupsSchema>;
/** WhatsApp adds a tracking part when a link is copied. Only the link itself is kept. */
export const cleanGroupLink = (typed: string): string => typed.trim().split(/[?#]/)[0] ?? '';
export const isGroupLink = (link: string): boolean => /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{10,60}$/.test(link);
