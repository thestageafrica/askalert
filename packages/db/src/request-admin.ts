import { z } from 'zod';
import type { AdminUiRole } from './admin-roles';

/**
 * Admin request management rules (Prompt 74).
 * The same rules live in SQL (supabase/migrations/20260364000001_admin_request_management.sql).
 * The database enforces them. This file is what the screens and the tests use.
 */

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------

export const REQUEST_ACTIONS = [
  'nudge',
  'widen',
  'narrow',
  'add_vendor',
  'message_buyer',
  'cancel',
  'reassign_inspection',
  'close_unmet',
] as const;
export type RequestAction = (typeof REQUEST_ACTIONS)[number];

/**
 * Mirrors the role checks in the admin_*_request functions.
 * Super admin and operations act. Support can view and message. Read-only can only view.
 */
export function requestActionAllowed(role: AdminUiRole, action: RequestAction): boolean {
  if (action === 'message_buyer') {
    return role === 'super_admin' || role === 'operations' || role === 'support';
  }
  return role === 'super_admin' || role === 'operations';
}

// ---------------------------------------------------------------------------
// Stuck requests
// ---------------------------------------------------------------------------

export const STUCK_DEFAULT_HOURS = 24;

/** A request is waiting on vendors while it is active and the search is out or collecting answers. */
export function isWaitingOnVendors(requestStatus: string, missionStatus: string | null): boolean {
  return requestStatus === 'active' && (missionStatus === 'OUTREACH' || missionStatus === 'COLLECTING');
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Hours since the vendors last answered. Never negative. Null when there is no date.
 * Mirrors waiting_hours in admin_list_requests().
 */
export function hoursWaiting(waitingSince: string | null, now: Date): number | null {
  if (!waitingSince) {
    return null;
  }
  const diff = now.getTime() - new Date(waitingSince).getTime();
  if (Number.isNaN(diff)) {
    return null;
  }
  return Math.max(0, Math.floor(diff / HOUR_MS));
}

/**
 * Stuck means: waiting on vendors, and the last vendor answer (or the first contact, or the start of
 * the search) is older than X hours. Mirrors is_stuck in admin_list_requests().
 */
export function isRequestStuck(input: {
  waiting: boolean;
  waitingSince: string | null;
  now: Date;
  hours?: number;
}): boolean {
  if (!input.waiting || !input.waitingSince) {
    return false;
  }
  const since = new Date(input.waitingSince).getTime();
  if (Number.isNaN(since)) {
    return false;
  }
  const hours = Math.max(1, Math.min(input.hours ?? STUCK_DEFAULT_HOURS, 720));
  return since < input.now.getTime() - hours * HOUR_MS;
}

// ---------------------------------------------------------------------------
// Inspections: how far a visit has got. Mirrors inspection_state_rank().
// ---------------------------------------------------------------------------

const INSPECTION_RANK: Readonly<Record<string, number>> = {
  INSPECTION_REQUESTED: 1,
  ACCEPTED: 2,
  SCHEDULED: 3,
  FEE_PAID: 4,
  ARRIVED: 5,
  QUOTE_SUBMITTED: 6,
  QUOTE_APPROVED: 7,
  JOB_PAID: 8,
  IN_PROGRESS: 9,
  COMPLETED: 10,
  WARRANTY: 11,
  CLOSED: 10,
};

export function inspectionStateRank(state: string): number {
  return INSPECTION_RANK[state] ?? 0;
}

/** States where the visit can still be moved to another vendor. Mirrors admin_reassign_inspection(). */
export function inspectionCanReassign(state: string): boolean {
  return ['INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED', 'FEE_PAID'].includes(state);
}

/** True when money is already tied up, so the request cannot be cancelled. Mirrors admin_cancel_request(). */
export function inspectionHasPaidWork(state: string): boolean {
  const rank = inspectionStateRank(state);
  return rank >= 4 && rank <= 9;
}

export type FunnelCounts = {
  inspections_booked: number;
  paid: number;
  completed: number;
  quotes: number;
  approvals: number;
  jobs: number;
  warranty_claims: number;
};

/**
 * Funnel counts for a list of visits. A visit counts at every step it reached, from its current state
 * or its history. Mirrors admin_inspection_funnel().
 */
export function funnelFromInspections(
  visits: ReadonlyArray<{ state: string; eventStates: readonly string[]; warrantyRemedy: string | null }>,
): FunnelCounts {
  const counts: FunnelCounts = {
    inspections_booked: 0,
    paid: 0,
    completed: 0,
    quotes: 0,
    approvals: 0,
    jobs: 0,
    warranty_claims: 0,
  };
  for (const visit of visits) {
    const rank = Math.max(inspectionStateRank(visit.state), ...visit.eventStates.map(inspectionStateRank));
    counts.inspections_booked += 1;
    counts.paid += rank >= 4 ? 1 : 0;
    counts.completed += rank >= 10 ? 1 : 0;
    counts.quotes += rank >= 6 ? 1 : 0;
    counts.approvals += rank >= 7 ? 1 : 0;
    counts.jobs += rank >= 8 ? 1 : 0;
    const claim =
      visit.state === 'WARRANTY' ||
      visit.warrantyRemedy !== null ||
      visit.eventStates.includes('WARRANTY');
    counts.warranty_claims += claim ? 1 : 0;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Plain-English text
// ---------------------------------------------------------------------------

export const NOT_LIVE_TEXT = 'Leads are not live yet.';

export const REQUEST_SOURCES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'web', label: 'App' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'agent', label: 'Agent' },
];

export function requestSourceLabel(source: string): string {
  return REQUEST_SOURCES.find((item) => item.value === source)?.label ?? source;
}

/** The statuses the queue can filter by. They follow the search, then the outcome. */
export const REQUEST_STATUSES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'waiting_for_account', label: 'Waiting for account' },
  { value: 'needs_clarification', label: 'Needs one detail' },
  { value: 'draft', label: 'Draft' },
  { value: 'clarifying', label: 'Getting details' },
  { value: 'searching', label: 'Searching' },
  { value: 'outreach', label: 'Asking vendors' },
  { value: 'collecting', label: 'Collecting quotes' },
  { value: 'ranking', label: 'Ranking quotes' },
  { value: 'awaiting_user', label: 'Quotes ready' },
  { value: 'booked', label: 'Booked' },
  { value: 'expired', label: 'Expired' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'unmet', label: 'Closed, unmet demand' },
];

/** Prompt 81 lifecycle labels for the desk. */
export const REQUEST_LIFECYCLE_LABELS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'MATCHING', label: 'Matching' },
  { value: 'OUTREACH', label: 'Asking vendors' },
  { value: 'COLLECTING', label: 'Collecting quotes' },
  { value: 'SHORTLISTED', label: 'Shortlisted' },
  { value: 'NEGOTIATING', label: 'Negotiating' },
  { value: 'AWAITING_BUYER', label: 'Awaiting buyer' },
  { value: 'BOOKED', label: 'Booked' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CLOSED', label: 'Closed' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'NEEDS_ADMIN', label: 'Needs admin' },
];

export function lifecycleLabel(lifecycle: string | null | undefined): string {
  if (!lifecycle) {
    return 'Unknown';
  }
  return REQUEST_LIFECYCLE_LABELS.find((item) => item.value === lifecycle)?.label ?? lifecycle;
}

export function requestStatusLabel(status: string): string {
  return REQUEST_STATUSES.find((item) => item.value === status)?.label ?? status;
}

const INSPECTION_TEXT: Readonly<Record<string, string>> = {
  INSPECTION_REQUESTED: 'Visit requested',
  ACCEPTED: 'Vendor accepted',
  SCHEDULED: 'Visit scheduled',
  FEE_PAID: 'Visit fee paid',
  ARRIVED: 'Vendor arrived',
  QUOTE_SUBMITTED: 'Quote sent',
  QUOTE_APPROVED: 'Quote approved',
  JOB_PAID: 'Job paid',
  IN_PROGRESS: 'Job in progress',
  COMPLETED: 'Completed',
  WARRANTY: 'Warranty claim',
  CLOSED: 'Closed',
  DECLINED: 'Declined',
  EXPIRED: 'Expired',
  VENDOR_NO_SHOW: 'Vendor did not come',
  BUYER_NO_SHOW: 'Buyer was not there',
  CANCELLED: 'Cancelled',
};

export function inspectionStateLabel(state: string | null): string {
  if (!state) {
    return 'No visit';
  }
  return INSPECTION_TEXT[state] ?? state;
}

/** The buyer is only ever the last four digits, or the word the database gives an account with no known number. */
export function maskedBuyer(last4: string | null): string {
  if (last4 === 'user') return 'WhatsApp: username account';
  return last4 && /^[0-9]{4}$/.test(last4) ? `•••• ${last4}` : 'No number on file';
}

const CANDIDATE_TEXT: Readonly<Record<string, string>> = {
  selected: 'Picked, not asked yet',
  contacted: 'Asked',
  nudged: 'Nudged',
  responded: 'Answered',
  ignored: 'No answer',
  declined: 'Said no',
};

export function candidateStatusLabel(status: string): string {
  return CANDIDATE_TEXT[status] ?? status;
}

const LEAD_TEXT: Readonly<Record<string, string>> = {
  pending_send: 'Waiting to send',
  sent: 'Sent',
  viewed: 'Opened',
  quoted: 'Quoted',
  declined: 'Said no',
  expired: 'Expired',
  withdrawn: 'Withdrawn',
};

export function leadStatusLabel(status: string): string {
  return LEAD_TEXT[status] ?? status;
}

const TIMELINE_TEXT: Readonly<Record<string, string>> = {
  request_created: 'Request sent in',
  vendor_contacted: 'Vendor asked',
  vendor_nudged: 'Vendor nudged',
  vendor_responded: 'Vendor answered',
  quote_received: 'Quote received',
  lead_created: 'Lead made',
  booking_created: 'Booking made',
  admin_nudge: 'Admin nudged the vendors',
  admin_widen: 'Admin widened the search',
  admin_narrow: 'Admin narrowed the search',
  admin_add_vendor: 'Admin added a vendor',
  admin_message_buyer: 'Admin messaged the buyer',
  admin_cancel: 'Admin cancelled the request',
  admin_reassign_inspection: 'Admin moved the visit to another vendor',
  admin_close_unmet: 'Admin closed it as unmet demand',
  created: 'Request created',
  edited: 'Request edited',
  matched: 'Vendors matched',
  lead_sent: 'Lead sent',
  widened: 'Search widened',
  narrowed: 'Search narrowed',
  accepted: 'Quote accepted',
  booked: 'Booked',
  cancelled: 'Cancelled',
  expired: 'Expired',
  closed: 'Closed',
  admin_action: 'Admin action',
  state_changed: 'Status changed',
  nudge: 'Nudge sent',
  shortlist_ready: 'Shortlist ready',
  shortlist_reminder: 'Shortlist reminder',
  parked: 'Parked',
  reopened: 'Reopened',
  muted: 'Updates muted',
  unmuted: 'Updates unmuted',
  vendors_contacted: 'Vendors contacted',
  first_quote: 'First quote in',
  nothing_yet: 'Nothing yet',
  negotiation_update: 'Negotiation update',
  deal_agreed: 'Deal agreed',
  inspection_scheduled: 'Inspection scheduled',
  check_in_code: 'Check-in code',
  quote_ready_approve: 'Quote ready to approve',
  job_started: 'Job started',
  job_completed: 'Job completed',
  payment_due: 'Payment due',
  review_request: 'Review requested',
  claim_update: 'Claim update',
};

/** One line for a timeline row. Visit steps read from the visit state in the kind. */
export function timelineLabel(kind: string): string {
  const known = TIMELINE_TEXT[kind];
  if (known) {
    return known;
  }
  if (kind.startsWith('inspection_')) {
    return `Visit: ${inspectionStateLabel(kind.slice('inspection_'.length).toUpperCase())}`;
  }
  return kind;
}

// ---------------------------------------------------------------------------
// Hiding contact details. Mirrors redact_contact_text(). Both read the same fixture.
// ---------------------------------------------------------------------------

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NUMBER_PATTERN = /\+?[0-9](?:[ ()-]{0,2}[0-9]){8,}/g;
const ISO_DAY = '20[2-4][0-9]-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])';
const DAY_FIRST = '(?:0[1-9]|[12][0-9]|3[01])-(?:0[1-9]|1[0-2])-20[2-4][0-9]';
const TIME = '[T ]{1,2}(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\\.[0-9]{1,6})?)?(?:Z|[+-](?:0[0-9]|1[0-4]):?[0-5][0-9])?';
/** A real date, with its time, that does not continue a number. It is set aside so its digits are not read as a phone number. */
const DATE_PATTERN = new RegExp(`(?<![0-9+][ ()-]{0,2})((?:${ISO_DAY}|${DAY_FIRST}))((?:${TIME})?)(?![0-9])`, 'g');
const ASIDE = String.fromCharCode(1);
const NEXT_DATE = new RegExp(`(${ASIDE}[ -]{1,3})(${ISO_DAY})(?![0-9])`, 'g');

export function redactContactText(text: string): string {
  return text
    .replaceAll(ASIDE, '')
    .replace(EMAIL_PATTERN, '[email hidden]')
    .replace(DATE_PATTERN, `${ASIDE}$1${ASIDE}$2${ASIDE}`)
    .replace(NEXT_DATE, `$1$2${ASIDE}`)
    .replace(NUMBER_PATTERN, '[number hidden]')
    .replaceAll(ASIDE, '');
}

/** True when the text holds an email or a phone-like number. Mirrors the message check in SQL. */
export function hasContactDetails(text: string): boolean {
  return redactContactText(text) !== text;
}

export const REQUEST_REASON_MIN = 5;
export const REQUEST_REASON_MAX = 500;
export const BUYER_MESSAGE_MAX = 1000;

// ---------------------------------------------------------------------------
// Errors in plain English
// ---------------------------------------------------------------------------

export function describeRequestError(message: string): string {
  if (message.includes('not_authorised') || message.includes('permission denied')) {
    return 'Your role cannot do this.';
  }
  const known: ReadonlyArray<[string, string]> = [
    ['no_request', 'We could not find that request.'],
    ['no_mission', 'This request has no search yet.'],
    ['no_vendor', 'We could not find that vendor.'],
    ['no_booking', 'We could not find that visit.'],
    ['no_request_link', 'This visit is not linked to a request.'],
    ['not_open', 'This request is already finished, so it cannot change.'],
    ['not_nudgeable', 'Only a request that is waiting on vendors can be nudged.'],
    ['rate_limited', 'This request was nudged in the last 30 minutes. Try again later.'],
    ['plan_cap_reached', 'The buyer’s plan does not allow more vendors on one request.'],
    ['below_contacted', 'The search cannot go below the vendors already asked.'],
    ['bad_direction', 'Pick widen or narrow.'],
    ['vendor_not_approved', 'Only an approved vendor can be added.'],
    ['vendor_not_verified', 'The new vendor must be approved and ID-verified.'],
    ['already_candidate', 'This vendor is already on the request.'],
    ['buyer_chose_one', 'The buyer asked one vendor only, and has not opened the request to others yet.'],
    ['people_blocked', 'This buyer and this vendor have a block between them, so the vendor cannot be added.'],
    ['same_vendor', 'Pick a different vendor.'],
    ['not_reassignable', 'The visit has started, so it cannot move to another vendor.'],
    ['has_paid_work', 'A visit or booking is already paid. Sort that out first.'],
    ['use_desk', 'This buyer is on WhatsApp. Use the WhatsApp desk to write to them.'],
    ['reason_required', 'Add a reason of at least 5 characters.'],
    ['message_required', 'Write a message of at least 5 characters.'],
    ['message_has_contact_details', 'Take phone numbers and emails out of the message.'],
    ['text_too_long', 'That text is too long.'],
    ['bad_range', 'The start date must be before the end date.'],
  ];
  for (const [code, text] of known) {
    if (message.includes(code)) {
      return text;
    }
  }
  return 'We could not do that. Please try again.';
}

// ---------------------------------------------------------------------------
// Replies from the database. Checked with Zod before the screens use them.
// ---------------------------------------------------------------------------

/** A row with a missing text value still shows, as an empty string. */
const textOrEmpty = z.string().nullable().transform((v) => v ?? '');
export const requestRowSchema = z.object({
  id: z.string(),
  reference: textOrEmpty,
  source: textOrEmpty,
  category_slug: textOrEmpty,
  type_slug: z.string().nullish().transform((v) => v ?? null),
  service_slugs: z.array(z.string()).nullable().transform((v) => v ?? []),
  area_slug: textOrEmpty,
  status: textOrEmpty,
  lifecycle: z.string().nullable().optional(),
  created_at: z.string(),
  last_activity_at: z.string().nullish().transform((v) => v ?? null),
  quotes: z.coerce.number().int().catch(0),
  inspection_state: z.string().nullish().transform((v) => v ?? null),
  buyer_last4: z.string().nullish().transform((v) => v ?? null),
  is_stuck: z.boolean().nullable().transform((v) => v ?? false),
  waiting_hours: z.number().nullable().transform((v) => (v === null ? null : Math.round(v))),
  total_count: z.coerce.number().int(),
  /** The code of a likely twin from the other channel. Staff decide; nothing is merged. */
  duplicate_of: z.string().nullish().transform((v) => v ?? null),
});
export type AdminRequestRow = z.infer<typeof requestRowSchema>;

const vendorLineSchema = z.object({ vendor_name: z.string() });

export const requestDetailSchema = z.object({
  duplicate_of: z.string().nullish().transform((v) => v ?? null),
  id: z.string().uuid(),
  reference: z.string(),
  source: z.string(),
  category_slug: z.string(),
  type_slug: z.string().nullish().transform((v) => v ?? null),
  service_slugs: z.array(z.string()),
  area_slug: z.string(),
  status: z.string(),
  request_status: z.string(),
  /** Prompt 81 shared lifecycle. Optional until every desk call fills it in. */
  lifecycle: z.string().nullable().optional(),
  created_at: z.string(),
  last_activity_at: z.string().nullish().transform((v) => v ?? null),
  quotes: z.number().int(),
  inspection_state: z.string().nullish().transform((v) => v ?? null),
  buyer_last4: z.string().nullish().transform((v) => v ?? null),
  waiting_since: z.string().nullable(),
  /** Empty when the search never started, so there is nobody to wait for. */
  is_waiting: z.boolean().nullable().transform((v) => v ?? false),
  budget_min_minor: z.number().int().nullable(),
  budget_max_minor: z.number().int().nullable(),
  currency: z.string(),
  need: z.record(z.unknown()),
  catalog_version: z.object({ id: z.string(), version_number: z.number().int() }).nullable(),
  catalog_version_in_request: z.string().nullable(),
  mission: z
    .object({
      id: z.string(),
      status: z.string(),
      top_n: z.number().int(),
      matched_count: z.number().int(),
      response_deadline_at: z.string().nullable(),
      collect_deadline_at: z.string().nullable(),
      expires_at: z.string().nullable(),
      state_entered_at: z.string(),
    })
    .nullable(),
  can_message_in_app: z.boolean(),
  desk_thread_id: z.string().nullable(),
  leads_live: z.boolean(),
  vendor_cap: z.number().int(),
  candidates: z.array(
    vendorLineSchema.extend({
      vendor_profile_id: z.string(),
      status: z.string(),
      match_score: z.number().nullable(),
      contacted_at: z.string().nullable(),
      nudged_at: z.string().nullable(),
      responded_at: z.string().nullable(),
    }),
  ),
  leads: z.array(
    vendorLineSchema.extend({
      lead_ref: z.string(),
      status: z.string(),
      sent_at: z.string(),
      quoted_amount_minor: z.number().int().nullable(),
      currency: z.string(),
      expires_at: z.string().nullable(),
    }),
  ),
  quote_list: z.array(
    vendorLineSchema.extend({
      id: z.string(),
      amount_minor: z.number().int(),
      currency: z.string(),
      status: z.string(),
      rank_score: z.number().nullable(),
      rank_reason: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
  inspections: z.array(
    z.object({
      id: z.string(),
      service_slug: z.string(),
      state: z.string(),
      vendor_profile_id: z.string().nullable(),
      vendor_name: z.string().nullable(),
      fee_minor: z.number().int(),
      currency: z.string(),
      fee_paid: z.boolean(),
      quote_total_minor: z.number().int().nullable(),
      job_paid: z.boolean(),
      can_reassign: z.boolean(),
      created_at: z.string(),
    }),
  ),
  bookings: z.array(
    vendorLineSchema.extend({
      id: z.string(),
      status: z.string(),
      total_minor: z.number().int(),
      currency: z.string(),
      created_at: z.string(),
    }),
  ),
  claims: z.array(
    z.object({ booking_id: z.string(), state: z.string(), remedy: z.string().nullable() }),
  ),
  actions: z.array(
    z.object({
      kind: z.string(),
      result: z.enum(['done', 'not_live']),
      reason: z.string().nullable(),
      by: z.string(),
      at: z.string(),
    }),
  ),
  unmet_demand: z.array(
    z.object({ matched_count: z.number().int(), required_count: z.number().int(), created_at: z.string() }),
  ),
  timeline: z.array(z.object({ at: z.string(), kind: z.string(), detail: z.string() })),
  outreach: z
    .object({
      matches: z.array(z.record(z.unknown())).default([]),
      leads: z.array(z.record(z.unknown())).default([]),
      quotes: z.array(z.record(z.unknown())).default([]),
      deliveryAttempts: z.array(z.record(z.unknown())).default([]),
      deliveryByChannel: z.record(z.unknown()).default({}),
      metrics: z.record(z.unknown()).default({}),
      leadsLive: z.boolean().optional(),
    })
    .optional(),
  buyerDeliveries: z
    .array(
      z.object({
        id: z.string(),
        milestone: z.string(),
        channel: z.string(),
        status: z.string(),
        title: z.string(),
        body: z.string(),
        reason: z.string().nullable().optional(),
        created_at: z.string(),
      }),
    )
    .optional(),
});
export type RequestDetail = z.infer<typeof requestDetailSchema>;

export const opsSummarySchema = z.object({
  requests_today: z.number().int(),
  quotes_ready: z.number().int(),
  inspections_open: z.number().int(),
  bookings_today: z.number().int(),
  stuck: z.number().int(),
  stuck_hours: z.number().int(),
  active_vendors: z.number().int(),
  leads_live: z.boolean(),
});
export type OpsSummary = z.infer<typeof opsSummarySchema>;

export const inspectionFunnelSchema = z.object({
  from: z.string(),
  to: z.string(),
  requests: z.number().int(),
  inspections_booked: z.number().int(),
  paid: z.number().int(),
  completed: z.number().int(),
  quotes: z.number().int(),
  approvals: z.number().int(),
  jobs: z.number().int(),
  warranty_claims: z.number().int(),
});
export type InspectionFunnel = z.infer<typeof inspectionFunnelSchema>;

const actionReplySchema = z
  .object({
    ok: z.literal(true),
    live: z.boolean().optional(),
    message: z.string().optional(),
    nudged: z.number().int().optional(),
    top_n: z.number().int().optional(),
    channel: z.string().optional(),
    buyer_notified: z.boolean().optional(),
    buyer_via_desk: z.boolean().optional(),
    vendors_notified: z.number().int().optional(),
    state: z.string().optional(),
    status: z.string().optional(),
  })
  .passthrough();
type ActionReply = z.infer<typeof actionReplySchema>;

// ---------------------------------------------------------------------------
// Calls. A thin layer over the database functions.
// ---------------------------------------------------------------------------

export type AdminRpcClient = {
  rpc: (
    name: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export type RequestResult<T> = { ok: true; value: T } | { ok: false; error: string };

export type RequestFilters = {
  status: string | null;
  category: string | null;
  source: string | null;
  area: string | null;
  from: string | null;
  to: string | null;
  hasQuotes: boolean | null;
  stuckOnly: boolean;
  stuckHours: number;
  search: string;
  sort: 'created' | 'activity' | 'quotes' | 'status' | 'reference';
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
};

export const DEFAULT_REQUEST_FILTERS: RequestFilters = {
  status: null,
  category: null,
  source: null,
  area: null,
  from: null,
  to: null,
  hasQuotes: null,
  stuckOnly: false,
  stuckHours: STUCK_DEFAULT_HOURS,
  search: '',
  sort: 'created',
  dir: 'desc',
  page: 0,
  pageSize: 25,
};

/** Request id to the code of its likely twin. A list still loads when this cannot be read. */
async function possibleDuplicates(client: AdminRpcClient, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await client.rpc('admin_request_duplicates', { p_request_ids: ids });
  const rows = !error && Array.isArray(data) ? (data as Array<{ request_id?: unknown; other_ref?: unknown }>) : [];
  return new Map(
    rows.flatMap((row) =>
      typeof row.request_id === 'string' && typeof row.other_ref === 'string' ? [[row.request_id, row.other_ref] as const] : [],
    ),
  );
}

export async function listRequests(
  client: AdminRpcClient,
  filters: RequestFilters,
): Promise<RequestResult<{ rows: AdminRequestRow[]; total: number }>> {
  const { data, error } = await client.rpc('admin_list_requests', {
    p_status: filters.status,
    p_category: filters.category,
    p_source: filters.source,
    p_area: filters.area,
    p_from: filters.from,
    p_to: filters.to,
    p_has_quotes: filters.hasQuotes,
    p_stuck_only: filters.stuckOnly,
    p_stuck_hours: filters.stuckHours,
    p_search: filters.search.trim() || null,
    p_sort: filters.sort,
    p_dir: filters.dir,
    p_limit: filters.pageSize,
    p_offset: filters.page * filters.pageSize,
  });
  if (error) {
    return { ok: false, error: describeRequestError(error.message) };
  }
  const parsed = z.array(requestRowSchema).safeParse(data ?? []);
  if (!parsed.success) {
    return { ok: false, error: 'The request list came back in a shape we did not expect.' };
  }
  const twins = await possibleDuplicates(client, parsed.data.map((row) => row.id));
  const rows = parsed.data.map((row) => ({ ...row, duplicate_of: twins.get(row.id) ?? null }));
  return { ok: true, value: { rows, total: rows[0]?.total_count ?? 0 } };
}

export async function getRequestDetail(
  client: AdminRpcClient,
  requestId: string,
): Promise<RequestResult<RequestDetail>> {
  const { data, error } = await client.rpc('admin_get_request', { p_request_id: requestId });
  if (error) {
    return { ok: false, error: describeRequestError(error.message) };
  }
  const lifecycleCall = await client.rpc('admin_request_lifecycle', { p_request_id: requestId });
  const lifecycle =
    !lifecycleCall.error && typeof lifecycleCall.data === 'string' ? lifecycleCall.data : null;
  const outreachCall = await client.rpc('admin_request_outreach_timeline', {
    p_request_id: requestId,
  });
  const outreach =
    !outreachCall.error && outreachCall.data && typeof outreachCall.data === 'object'
      ? outreachCall.data
      : undefined;
  const deliveriesCall = await client.rpc('admin_list_buyer_deliveries', {
    p_request_id: requestId,
  });
  const buyerDeliveries =
    !deliveriesCall.error &&
    deliveriesCall.data &&
    typeof deliveriesCall.data === 'object' &&
    Array.isArray((deliveriesCall.data as { deliveries?: unknown }).deliveries)
      ? (deliveriesCall.data as { deliveries: unknown[] }).deliveries
      : [];
  const duplicate_of = (await possibleDuplicates(client, [requestId])).get(requestId) ?? null;
  const parsed = requestDetailSchema.safeParse(
    data && typeof data === 'object'
      ? { ...(data as object), lifecycle, outreach, buyerDeliveries, duplicate_of }
      : data,
  );
  if (!parsed.success) {
    // The name of the field only, never what is in it.
    return { ok: false, error: `This request could not be read. Reason code: ${parsed.error.issues[0]?.path.join('.') || 'reply'}` };
  }
  return { ok: true, value: parsed.data };
}

export async function getOpsSummary(
  client: AdminRpcClient,
  stuckHours: number = STUCK_DEFAULT_HOURS,
): Promise<RequestResult<OpsSummary>> {
  const { data, error } = await client.rpc('admin_ops_summary', { p_stuck_hours: stuckHours });
  if (error) {
    return { ok: false, error: describeRequestError(error.message) };
  }
  const parsed = opsSummarySchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'The numbers came back in a shape we did not expect.' };
  }
  return { ok: true, value: parsed.data };
}

export async function getInspectionFunnel(
  client: AdminRpcClient,
  range: { from: string | null; to: string | null },
): Promise<RequestResult<InspectionFunnel>> {
  const { data, error } = await client.rpc('admin_inspection_funnel', {
    p_from: range.from,
    p_to: range.to,
  });
  if (error) {
    return { ok: false, error: describeRequestError(error.message) };
  }
  const parsed = inspectionFunnelSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'The funnel came back in a shape we did not expect.' };
  }
  return { ok: true, value: parsed.data };
}

export type RequestActionInput =
  | { action: 'nudge'; requestId: string; reason?: string }
  | { action: 'widen' | 'narrow'; requestId: string; count?: number; reason?: string }
  | { action: 'add_vendor'; requestId: string; vendorProfileId: string; reason: string }
  | { action: 'message_buyer'; requestId: string; message: string }
  | { action: 'cancel' | 'close_unmet'; requestId: string; reason: string }
  | { action: 'reassign_inspection'; bookingId: string; vendorProfileId: string; reason: string };

/** What the screen says after an action. Plain English. */
export function describeActionResult(action: RequestAction, reply: ActionReply): string {
  if (reply.live === false) {
    return `${NOT_LIVE_TEXT} We saved a note of this in the request history.`;
  }
  switch (action) {
    case 'nudge':
      return reply.nudged
        ? `Nudged ${reply.nudged} ${reply.nudged === 1 ? 'vendor' : 'vendors'}.`
        : 'Everyone who can be nudged has been nudged already.';
    case 'widen':
    case 'narrow':
      return `The search now reaches up to ${reply.top_n ?? 0} ${reply.top_n === 1 ? 'vendor' : 'vendors'}.`;
    case 'add_vendor':
      return 'The vendor was added to this request.';
    case 'message_buyer':
      return 'The buyer will see your message in the app.';
    case 'cancel': {
      const vendors = reply.vendors_notified ?? 0;
      const buyer = reply.buyer_notified ? ' The buyer was told in the app.' : '';
      const vendorLine =
        vendors === 0
          ? ' No vendors needed telling.'
          : ` ${vendors} ${vendors === 1 ? 'vendor was' : 'vendors were'} told.`;
      const desk = reply.buyer_via_desk ? ' Tell the buyer in the WhatsApp desk.' : '';
      return `The request is cancelled.${buyer}${vendorLine}${desk}`;
    }
    case 'reassign_inspection':
      return reply.state === 'INSPECTION_REQUESTED'
        ? 'The visit moved. The new vendor has to accept it.'
        : 'The visit moved to the new vendor.';
    case 'close_unmet':
      return reply.buyer_via_desk
        ? 'Closed and saved as unmet demand. Tell the buyer in the WhatsApp desk.'
        : 'Closed and saved as unmet demand. The buyer was told in the app.';
  }
}

/** Same checks as the database, so the screen can say what is wrong before it asks. */
export function checkActionInput(input: RequestActionInput): string | null {
  if ('reason' in input && input.reason !== undefined) {
    const reason = input.reason.trim();
    const required = input.action !== 'nudge' && input.action !== 'widen' && input.action !== 'narrow';
    if (reason.length > REQUEST_REASON_MAX) {
      return describeRequestError('text_too_long');
    }
    if (required && reason.length < REQUEST_REASON_MIN) {
      return describeRequestError('reason_required');
    }
  }
  if (input.action === 'message_buyer') {
    const message = input.message.trim();
    if (message.length < REQUEST_REASON_MIN) {
      return describeRequestError('message_required');
    }
    if (message.length > BUYER_MESSAGE_MAX) {
      return describeRequestError('text_too_long');
    }
    if (hasContactDetails(message)) {
      return describeRequestError('message_has_contact_details');
    }
  }
  return null;
}

export async function runRequestAction(
  client: AdminRpcClient,
  input: RequestActionInput,
): Promise<RequestResult<string>> {
  const problem = checkActionInput(input);
  if (problem) {
    return { ok: false, error: problem };
  }

  let name: string;
  let args: Record<string, unknown>;
  switch (input.action) {
    case 'nudge':
      name = 'admin_nudge_request_vendors';
      args = { p_request_id: input.requestId, p_reason: input.reason ?? '' };
      break;
    case 'widen':
    case 'narrow':
      name = 'admin_resize_request_search';
      args = {
        p_request_id: input.requestId,
        p_direction: input.action,
        p_count: input.count ?? 1,
        p_reason: input.reason ?? '',
      };
      break;
    case 'add_vendor':
      name = 'admin_add_request_vendor';
      args = { p_request_id: input.requestId, p_vendor_profile_id: input.vendorProfileId, p_reason: input.reason };
      break;
    case 'message_buyer':
      name = 'admin_message_request_buyer';
      args = { p_request_id: input.requestId, p_message: input.message.trim() };
      break;
    case 'cancel':
      name = 'admin_cancel_request';
      args = { p_request_id: input.requestId, p_reason: input.reason };
      break;
    case 'close_unmet':
      name = 'admin_close_request_unmet';
      args = { p_request_id: input.requestId, p_reason: input.reason };
      break;
    case 'reassign_inspection':
      name = 'admin_reassign_inspection';
      args = {
        p_booking_id: input.bookingId,
        p_new_vendor_profile_id: input.vendorProfileId,
        p_reason: input.reason,
      };
      break;
  }

  const { data, error } = await client.rpc(name, args);
  if (error) {
    return { ok: false, error: describeRequestError(error.message) };
  }
  const parsed = actionReplySchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'The reply came back in a shape we did not expect.' };
  }
  return { ok: true, value: describeActionResult(input.action, parsed.data) };
}
