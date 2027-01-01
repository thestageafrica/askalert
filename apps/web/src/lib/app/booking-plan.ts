/**
 * Booking plan: the one place the screens learn what a booking looks like.
 *
 * Everything shown (stages, the next action, the timeline) comes from the server function
 * get_booking_plan. This file only
 *   - validates what the server returns,
 *   - turns codes into plain words (no raw keys ever reach a screen),
 *   - runs the server function behind each button.
 * It never works out a price, a stage or who acts next.
 */
import { countOf } from '@askalert/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';
import { fetchPaymentCheck } from './payout-parts';
import { jobQuoteSchema, type JobQuoteItem } from './job-quote';
import { linkProblem, rpcAfterLinkCheck } from './link-check';

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

// ── Contract ────────────────────────────────────────────────────────────────

export type BookingAction = {
  key: string;
  purpose?: string;
  amount_minor?: number | null;
  disabled?: boolean;
  disabled_reason?: string;
  change_id?: string;
  visit_at?: string | null;
  secondary?: BookingAction[];
};

// The server may send null for a field that is not set. Treat null the same as missing, so one
// empty field never hides the whole booking.
const unset = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === null ? undefined : v), schema.optional());

const actionSchema: z.ZodType<BookingAction, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.object({
    key: z.string(),
    purpose: unset(z.string()),
    amount_minor: z.number().int().nullable().optional(),
    disabled: unset(z.boolean()),
    disabled_reason: unset(z.string()),
    change_id: unset(z.string()),
    visit_at: z.string().nullable().optional(),
    secondary: unset(z.array(actionSchema)),
  }),
);

const stageSchema = z.object({
  key: z.string(),
  status: z.enum(['done', 'current', 'upcoming', 'skipped']).catch('upcoming'),
  at: z.string().nullable().optional(),
});

const eventSchema = z.object({
  id: z.string(),
  event_key: z.string(),
  actor_role: z.string().nullable().optional(),
  amount_minor: z.number().int().nullable().optional(),
  meta: z.preprocess(
    (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null),
    z.record(z.string(), z.unknown()).nullable(),
  ).optional(),
  at: z.string(),
});

const changeSchema = z.object({
  id: z.string(),
  status: z.string(),
  amount_minor: z.number().int(),
  reason: z.string().nullable().optional(),
  over_cap: z.boolean().optional(),
});

const visitChangeSchema = z.object({
  id: z.string(),
  proposed_by_role: z.enum(['buyer', 'vendor']),
  proposed_for: z.string(),
  previous_at: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
});

const intOrNull = z.number().int().nullable().optional();

export const bookingPlanSchema = z.object({
  booking_id: z.string(),
  quote_type: z.string().nullable().optional(),
  current_stage: z.string(),
  terminal: z.string().nullable().optional(),
  state_version: z.number().int(),
  inspection_skipped: z.boolean().optional(),
  viewing: z.boolean().optional(),
  support_id: z.string().nullable().optional(),
  skip_status: z.string().nullable().optional(),
  inspection_fee_minor: intOrNull,
  credited_fee_minor: intOrNull,
  job_price_minor: intOrNull,
  job_counter_minor: intOrNull,
  balance_minor: intOrNull,
  extra_total_minor: intOrNull,
  auto_confirm_hours: intOrNull,
  auto_confirm_at: z.string().nullable().optional(),
  auto_confirm_hours_left: intOrNull,
  visit_scheduled_at: z.string().nullable().optional(),
  arrival_code: z.string().nullable().optional(),
  visit_change_count: z.number().int().optional(),
  visit_changes_left: z.number().int().optional(),
  visit_change: visitChangeSchema.nullable().optional(),
  arrived_at: z.string().nullable().optional(),
  buyer_ready_at: z.string().nullable().optional(),
  noshow_outcome: z.string().nullable().optional(),
  checkin_grace_minutes: z.number().int().optional(),
  checkin_opens_minutes: z.number().int().optional(),
  arrival_proof: z.string().nullable().optional(),
  visit_silence_hours: z.number().int().optional(),
  visit_case_open: z.boolean().optional(),
  vendor_marked_done_at: z.string().nullable().optional(),
  job_started_at: z.string().nullable().optional(),
  job_finished_at: z.string().nullable().optional(),
  job_price_due_at: z.string().nullable().optional(),
  job_quote: jobQuoteSchema.nullable().optional(),
  price_case: z.object({ reason: z.string(), due_at: z.string() }).nullable().optional(),
  refund_awaiting_minor: intOrNull,
  /** Buyer only: the amount that will be sent, and whether the processing fee is in it. */
  refund_awaiting_words: z.string().nullish(),
  /** Buyer only: what a full refund of everything paid would send. */
  full_refund_words: z.string().nullish(),
  caller_role: z.enum(['buyer', 'vendor', 'admin']),
  stages: z.array(stageSchema),
  next_action: actionSchema.nullable(),
  review: z
    .object({ rating: z.number().int().min(1).max(5), comment: z.string(), created_at: z.string() })
    .nullable()
    .optional(),
  change_requests: z.array(changeSchema).default([]),
  timeline: z.array(eventSchema).default([]),
});

export type BookingPlan = z.infer<typeof bookingPlanSchema>;
export type BookingStage = z.infer<typeof stageSchema>;
export type BookingEvent = z.infer<typeof eventSchema>;

export type PlanResult = { ok: true; plan: BookingPlan } | { ok: false; error: string; code: string };

export async function fetchBookingIdForRequest(
  client: AskAlertSupabase,
  requestId: string,
): Promise<{ ok: true; bookingId: string | null } | { ok: false; error: string }> {
  const { data, error } = await remote(client).rpc('get_request_booking_id', { p_request_id: requestId });
  if (error) return { ok: false, error: 'Could not load this booking.' };
  return { ok: true, bookingId: typeof data === 'string' ? data : null };
}

export async function fetchBookingPlan(client: AskAlertSupabase, bookingId: string): Promise<PlanResult> {
  const { data, error } = await remote(client).rpc('get_booking_plan', { p_booking_id: bookingId });
  if (error) {
    return { ok: false, code: 'load_failed', error: 'Could not load this booking. Try again in a moment.' };
  }
  const parsed = bookingPlanSchema.safeParse(data);
  if (!parsed.success) {
    // Only the path of the first bad field is kept (never a value), so the cause can be found.
    const path = parsed.error.issues[0]?.path.join('.') ?? '';
    return { ok: false, code: `bad_shape:${path}`, error: 'This booking came back in an unexpected format.' };
  }
  return { ok: true, plan: parsed.data };
}

// ── Words ── (shared with WhatsApp, see @askalert/core)
export {
  money,
  STAGE_COPY,
  stageLabel,
  stageCopy,
  RENT_NOTICE,
  PHONE_GROUPS,
  phoneSegments,
  disabledReasonText,
  actionCopy,
  secondaryLabel,
  eventLine,
  timelineLines,
  serviceHeadline,
  cleanTitle,
  INVOLVEMENT_LABEL,
  involvementLabel,
} from '@askalert/core';
export type { PhoneSegment, ActionCopy } from '@askalert/core';

// ── Doing things ────────────────────────────────────────────────────────────

export type ActionInput = {
  amountMinor?: number;
  text?: string;
  includesMaterials?: boolean;
  includesTransport?: boolean;
  /** Lines of an itemised job price. */
  items?: JobQuoteItem[];
  rating?: number;
  /** A visit time as an ISO string. */
  visitAt?: string;
  /** The arrival code the buyer read out. */
  code?: string;
  /** The buyer has seen the choice to pay in two parts, so the invoice can be made. */
  splitChosen?: boolean;
};

export type ActionResult =
  | { ok: true; stale?: false; redirectUrl?: string; paymentId?: string; message?: string; /** Show the check with the two-part choice before the invoice. */ checkFirst?: boolean }
  | { ok: false; stale?: boolean; error: string };

/** What each action needs typed in before it can run. */
export type InputKind = 'none' | 'quote_lines' | 'amount_terms' | 'amount' | 'amount_text' | 'text' | 'rating' | 'datetime' | 'datetime_reason' | 'code' | 'reason_optional';

export function inputKindFor(key: string): InputKind {
  switch (key) {
    case 'send_job_price':
    case 'send_job_price_form':
    case 'revise_job_quote':
      return 'quote_lines';
    case 'request_quote_changes':
      return 'text';
    case 'send_fixed_price':
      return 'amount_terms';
    case 'negotiate_job_price':
      return 'amount';
    case 'raise_extra_work':
      return 'amount_text';
    case 'report_issue':
      return 'text';
    case 'rate_vendor':
      return 'rating';
    case 'set_visit_time':
      return 'datetime';
    case 'propose_reschedule':
      return 'datetime_reason';
    case 'vendor_arrive':
      return 'code';
    case 'cancel_visit':
      return 'reason_optional';
    default:
      return 'none';
  }
}

const ERROR_TEXT: Record<string, string> = {
  stale_state_version: 'This booking changed. We loaded the latest.',
  wrong_stage: 'This booking has moved on. We loaded the latest.',
  terminal_stage: 'This booking is closed.',
  not_authorised: 'You cannot do this on this booking.',
  counter_round_used: 'You already used your one counter offer.',
  counter_not_lower: 'Your offer must be lower than the vendor’s price.',
  above_ceiling: 'That is above the most you set for this request.',
  invalid_counter: 'Enter an amount below the vendor’s price.',
  invalid_amount: 'Enter an amount greater than zero.',
  invalid_job_price: 'Enter a job price greater than zero.',
  invalid_items: 'Give every item a name and a price.',
  changes_already_requested: 'You already asked for changes. The vendor answers next.',
  change_limit_reached: 'You have asked for changes three times.',
  extra_work_unresolved: 'Answer the extra work request first.',
  change_request_open: 'There is already an open extra work request.',
  awaiting_admin_review: 'Our team is checking this extra work. You will be told when it is ready.',
  skip_not_allowed: 'This service needs an inspection.',
  visit_already_happened: 'The visit already happened.',
  reason_required: 'Add a short reason.',
  visit_time_in_past: 'Pick a time that has not passed yet.',
  visit_time_too_far: 'Pick a date within the next two weeks.',
  visit_time_required: 'Pick a date and time.',
  use_reschedule: 'The buyer has paid, so ask to reschedule instead.',
  reschedule_limit_reached: 'This visit has already been moved the most times allowed.',
  reschedule_too_late: 'It is too close to the visit to move it.',
  change_already_answered: 'That request was already answered.',
  visit_already_started: 'The visit has already started.',
  checkin_not_open: 'Check-in opens shortly before the visit time.',
  arrival_required: 'Check in at the visit first.',
  price_overdue: 'The time to send this price has passed. Our team is reviewing the booking.',
  reminded_recently: 'You can remind the vendor once a day.',
  too_early_to_report: 'You can report this a day after the inspection.',
  already_reported: 'Our team is already checking this booking.',
  stale_state: 'This booking changed. We loaded the latest.',
  code_required: 'Check in with the buyer’s arrival code first.',
  visit_photo_required: 'Send your visit photo first. It is on this booking.',
  invalid_outcome: 'That choice is not available.',
};

export function friendlyError(message: string | undefined): { text: string; stale: boolean } {
  const code = Object.keys(ERROR_TEXT).find((c) => message?.includes(c));
  const stale = code === 'stale_state_version' || code === 'wrong_stage' || code === 'stale_state';
  return { text: linkProblem(message)?.text ?? (code ? ERROR_TEXT[code]! : 'That did not go through. Please try again.'), stale };
}

function activeChange(plan: BookingPlan, statuses: string[]) {
  return plan.change_requests.find((c) => statuses.includes(c.status));
}

async function call(
  client: AskAlertSupabase,
  fn: string,
  args: Record<string, unknown>,
): Promise<ActionResult> {
  const { error } = await rpcAfterLinkCheck(client, fn, args);
  if (error) {
    const f = friendlyError(error.message);
    return { ok: false, stale: f.stale, error: f.text };
  }
  return { ok: true };
}

async function withMessage(result: Promise<ActionResult>, message: string): Promise<ActionResult> {
  const r = await result;
  return r.ok ? { ok: true, message } : r;
}

/** The job itself: where paying in two parts is offered, the buyer sees that choice first. The visit fee and extra work have no such choice. */
async function startJobPayment(client: AskAlertSupabase, plan: BookingPlan, purpose: string, chosen = false): Promise<ActionResult> {
  if (!chosen && (await fetchPaymentCheck(client, { bookingId: plan.booking_id }))?.split) return { ok: true, checkFirst: true };
  return startPayment(client, plan, purpose);
}

/** Every pay button opens the checkout pull-up first (paymentId); the pull-up leads to the invoice, whose Pay button goes to Flutterwave. */
async function startPayment(
  client: AskAlertSupabase,
  plan: BookingPlan,
  purpose: string,
): Promise<ActionResult> {
  const created = await rpcAfterLinkCheck(client, 'create_booking_payment', {
    p_booking_id: plan.booking_id,
    p_purpose: purpose,
    p_idempotency_key: null,
  });
  if (created.error) {
    const f = friendlyError(created.error.message);
    return { ok: false, stale: f.stale, error: f.text };
  }
  const row = created.data as { payment_id?: string } | null;
  if (!row?.payment_id) return { ok: false, error: 'Could not start the payment. Please try again.' };
  return { ok: true, paymentId: row.payment_id };
}

/**
 * Runs the server function behind one button. The state version always comes from the plan the
 * screen is showing, so a button from an old screen is refused by the server and nothing changes.
 */
export async function runBookingAction(
  client: AskAlertSupabase,
  plan: BookingPlan,
  action: BookingAction,
  input: ActionInput = {},
): Promise<ActionResult> {
  const id = plan.booking_id;
  const v = plan.state_version;
  switch (action.key) {
    case 'pay_inspection_fee':
      return startPayment(client, plan, 'inspection_fee');
    case 'pay_balance':
    case 'pay_service':
      return startJobPayment(client, plan, action.purpose ?? (action.key === 'pay_balance' ? 'inspection_balance' : 'service_payment'), input.splitChosen);
    case 'pay_change_order':
      return startPayment(client, plan, action.purpose ?? 'change_order');
    case 'accept_job_price': {
      const r = await call(client, 'booking_buyer_accept_job_price', { p_booking_id: id, p_state_version: v });
      if (!r.ok) return r;
      // Accepting leads straight to paying the balance.
      const next = await fetchBookingPlan(client, id);
      if (next.ok && next.plan.next_action && ['pay_balance', 'pay_service'].includes(next.plan.next_action.key)) {
        return startJobPayment(client, next.plan, next.plan.next_action.purpose ?? 'inspection_balance');
      }
      return r;
    }
    case 'accept_fixed_price': {
      const r = await call(client, 'buyer_accept_fixed_price', { p_booking_id: id });
      if (!r.ok) return r;
      const next = await fetchBookingPlan(client, id);
      if (next.ok && next.plan.next_action && ['pay_balance', 'pay_service'].includes(next.plan.next_action.key)) {
        return startJobPayment(client, next.plan, next.plan.next_action.purpose ?? 'service_payment');
      }
      return r;
    }
    case 'remind_vendor_price':
      return withMessage(call(client, 'booking_buyer_remind_price', { p_booking_id: id, p_state_version: v }), 'Reminder sent to the vendor.');
    case 'report_no_price':
    case 'report_inspection_not_done':
      return withMessage(
        call(client, 'booking_buyer_report_price', { p_booking_id: id, p_state_version: v, p_kind: action.key === 'report_no_price' ? 'no_price' : 'not_done' }),
        'Thank you. Our team will check and contact you.',
      );
    case 'request_quote_changes':
      return call(client, 'booking_buyer_request_quote_changes', { p_booking_id: id, p_state_version: v, p_note: input.text ?? '' });
    case 'decline_job_price':
      return call(client, 'booking_buyer_decline_job_price', { p_booking_id: id, p_state_version: v, p_reason: '' });
    case 'negotiate_job_price':
      return call(client, 'booking_buyer_counter_job_price', { p_booking_id: id, p_state_version: v, p_counter_minor: input.amountMinor ?? 0 });
    case 'accept_job_counter':
      return call(client, 'booking_vendor_respond_job_counter', { p_booking_id: id, p_state_version: v, p_accept: true });
    case 'keep_job_price':
      return call(client, 'booking_vendor_respond_job_counter', { p_booking_id: id, p_state_version: v, p_accept: false });
    case 'skip_inspection':
      return call(client, 'request_skip_inspection', { p_booking_id: id, p_by_role: 'buyer' });
    case 'no_inspection_needed':
      return call(client, 'request_skip_inspection', { p_booking_id: id, p_by_role: 'vendor' });
    case 'agree_skip_inspection':
      return call(client, 'respond_skip_inspection', { p_booking_id: id, p_accept: true });
    case 'keep_inspection':
      return plan.skip_status === 'price_sent' && plan.caller_role === 'buyer'
        ? call(client, 'buyer_decline_fixed_price', { p_booking_id: id })
        : call(client, 'respond_skip_inspection', { p_booking_id: id, p_accept: false });
    case 'send_fixed_price':
      return call(client, 'vendor_send_fixed_price', {
        p_booking_id: id,
        p_amount_minor: input.amountMinor ?? 0,
        p_inclusions: {
          includesMaterials: Boolean(input.includesMaterials),
          includesTransport: Boolean(input.includesTransport),
          conditions: input.text ?? '',
        },
      });
    case 'mark_visit_done':
      return call(client, 'booking_vendor_mark_visit_done', { p_booking_id: id, p_state_version: v });
    case 'mark_viewing_done':
      return call(client, 'booking_vendor_mark_visit_done', { p_booking_id: id, p_state_version: v });
    case 'confirm_viewing':
      return call(client, 'booking_buyer_viewing_result', { p_booking_id: id, p_state_version: v, p_result: 'viewed' });
    case 'viewing_not_happened':
      return withMessage(
        call(client, 'booking_buyer_viewing_result', { p_booking_id: id, p_state_version: v, p_result: 'not_happened' }),
        'Thank you. Our team will check and contact you.',
      );
    case 'send_job_price':
    case 'send_job_price_form':
    case 'revise_job_quote':
      return call(client, 'booking_vendor_send_job_quote', {
        p_booking_id: id,
        p_state_version: v,
        p_items: input.items ?? [],
        p_note: input.text ?? '',
      });
    case 'start_job':
      return call(client, 'vendor_start_booking', { p_booking_id: id });
    case 'mark_job_done':
      return call(client, 'booking_vendor_mark_job_done', { p_booking_id: id, p_state_version: v });
    case 'raise_extra_work':
      return call(client, 'vendor_request_change', {
        p_booking_id: id,
        p_amount_minor: input.amountMinor ?? 0,
        p_reason: input.text ?? '',
        p_photo_path: null,
      });
    case 'cancel_change_request': {
      const c = activeChange(plan, ['pending_admin', 'requested']);
      return c ? call(client, 'vendor_cancel_change_request', { p_change_id: c.id }) : { ok: false, stale: true, error: 'That request is already answered.' };
    }
    case 'approve_change':
    case 'decline_change': {
      const c = activeChange(plan, ['requested']);
      return c
        ? call(client, 'buyer_respond_change_request', { p_change_id: c.id, p_approve: action.key === 'approve_change' })
        : { ok: false, stale: true, error: 'That request is already answered.' };
    }
    case 'set_visit_time':
      return call(client, 'booking_set_visit_time', { p_booking_id: id, p_visit_at: input.visitAt ?? null, p_note: '' });
    case 'propose_reschedule':
      return call(client, 'booking_propose_visit_change', { p_booking_id: id, p_visit_at: input.visitAt ?? null, p_reason: input.text ?? '' });
    case 'accept_visit_change':
    case 'decline_visit_change':
      return action.change_id
        ? call(client, 'booking_respond_visit_change', { p_change_id: action.change_id, p_accept: action.key === 'accept_visit_change' })
        : { ok: false, stale: true, error: 'That request is already answered.' };
    case 'withdraw_visit_change':
      return action.change_id
        ? call(client, 'booking_withdraw_visit_change', { p_change_id: action.change_id })
        : { ok: false, stale: true, error: 'That request is already answered.' };
    case 'buyer_ready':
      return call(client, 'booking_buyer_ready', { p_booking_id: id });
    case 'cancel_visit':
      return call(client, 'booking_cancel_visit', { p_booking_id: id, p_state_version: v, p_reason: input.text ?? '' });
    case 'vendor_arrive': {
      const { data, error } = await remote(client).rpc('booking_vendor_arrive', { p_booking_id: id, p_code: input.code?.trim() || null });
      if (error) {
        const f = friendlyError(error.message);
        return { ok: false, stale: f.stale, error: f.text };
      }
      const r = data as { ok?: boolean; status?: string; tries_left?: number } | null;
      if (r?.ok) return { ok: true };
      if (r?.status === 'too_early') return { ok: false, error: 'Check-in opens shortly before the visit time.' };
      if (r?.status === 'locked') return { ok: false, error: 'Too many wrong codes. Check in without the code, or ask the buyer to contact support.' };
      if (r?.status === 'wrong_code') return { ok: false, error: `That code is not right. ${countOf(r.tries_left ?? 0, 'try', 'tries')} left.` };
      return { ok: false, error: 'That did not go through. Please try again.' };
    }
    case 'confirm_job_done':
      return call(client, 'booking_buyer_confirm_job_done', { p_booking_id: id, p_state_version: v });
    case 'report_issue':
      return call(client, 'booking_dispute', { p_booking_id: id, p_state_version: v, p_reason: input.text ?? '' });
    default:
      return { ok: false, error: 'This action is not available here.' };
  }
}

/** An action can be pressed only when the server did not mark it disabled. */
export function isUsable(action: BookingAction): boolean {
  return !action.disabled;
}

// ── Vendor job card ─────────────────────────────────────────────────────────

const vendorCardSchema = z.object({
  buyer_first_name: z.string().nullable().optional(),
  area_slug: z.string().nullable().optional(),
  visit_at: z.string().nullable().optional(),
  address_unlocked: z.boolean().default(false),
  address: z.string().nullable().optional(),
  preview_purpose: z.string().nullable().optional(),
  preview_receive_minor: z.number().int().nullable().optional(),
  received_minor: z.number().int().default(0),
});
export type VendorJobCard = z.infer<typeof vendorCardSchema>;

export async function fetchVendorJobCard(
  client: AskAlertSupabase,
  bookingId: string,
): Promise<{ ok: true; card: VendorJobCard } | { ok: false }> {
  const { data, error } = await remote(client).rpc('get_booking_vendor_card', { p_booking_id: bookingId });
  if (error) return { ok: false };
  const parsed = vendorCardSchema.safeParse(data);
  return parsed.success ? { ok: true, card: parsed.data } : { ok: false };
}

export function areaName(slug: string | null | undefined): string {
  if (!slug) return '';
  const last = slug.includes(':') ? slug.split(':').pop()! : slug;
  return last.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
