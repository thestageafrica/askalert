/**
 * Prompt 134: the WhatsApp side of a booking.
 *
 * There is no separate logic for prices, stages or payments here. Each message is written from
 * the recipient's own get_booking_plan (through the same shared words the app uses), and every
 * button carries a signed token that the server checks before it presses the same function the
 * app presses. This file only
 *   - signs and checks button tokens,
 *   - decides who is told about which event, and how (buttons, template, or not at all),
 *   - writes the message and the outbox row,
 *   - reads the amount a vendor or buyer typed back.
 * It never logs names, phone numbers or message text.
 */
import { readMoney, replaceAmounts } from '@askalert/core';
import {
  actionCopy,
  eventLine,
  money,
  secondaryLabel,
  serviceHeadline,
  webLinks,
  type BookingAction,
  type BookingPlanView,
} from '@askalert/core';
import { isWithinCustomerCareWindow } from './send-gate';
import { nextQuietHoursEnd } from './templates/quiet-hours';

// ── Button tokens ───────────────────────────────────────────────────────────

export const BOOKING_BUTTON_PREFIX = 'bk1.';
/** A button stays valid for a week; a changed booking refuses it sooner (state version). */
export const BOOKING_BUTTON_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** WhatsApp allows 256 characters in a button id. */
const MAX_BUTTON_ID = 256;

export type BookingButtonClaims = {
  bookingId: string;
  action: string;
  stateVersion: number;
  expiresAtMs: number;
};

const encoder = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

/**
 * The signature covers the person it was sent to, so a forwarded button does nothing for anyone else.
 * The person is not in the token itself.
 */
export async function signBookingButton(
  secret: string,
  userId: string,
  claims: BookingButtonClaims,
): Promise<string> {
  if (!secret) throw new Error('booking_button_secret_missing');
  const payload = b64url(
    encoder.encode(
      JSON.stringify({ b: claims.bookingId.replace(/-/g, ''), a: claims.action, v: claims.stateVersion, e: Math.floor(claims.expiresAtMs / 1000) }),
    ),
  );
  const sig = b64url((await hmac(secret, `${payload}|${userId}`)).slice(0, 16));
  const token = `${BOOKING_BUTTON_PREFIX}${payload}.${sig}`;
  if (token.length > MAX_BUTTON_ID) throw new Error('booking_button_too_long');
  return token;
}

export type VerifiedButton =
  | { ok: true; claims: BookingButtonClaims }
  | { ok: false; reason: 'not_booking_button' | 'malformed' | 'bad_signature' | 'expired' };

function dashed(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isBookingButtonId(id: string | undefined | null): boolean {
  return typeof id === 'string' && id.startsWith(BOOKING_BUTTON_PREFIX);
}

export async function verifyBookingButton(
  secret: string,
  userId: string,
  token: string,
  nowMs = Date.now(),
): Promise<VerifiedButton> {
  if (!isBookingButtonId(token)) return { ok: false, reason: 'not_booking_button' };
  const body = token.slice(BOOKING_BUTTON_PREFIX.length);
  const dot = body.lastIndexOf('.');
  if (dot < 0) return { ok: false, reason: 'malformed' };
  const payload = body.slice(0, dot);
  const sig = body.slice(dot + 1);
  let parsed: { b?: unknown; a?: unknown; v?: unknown; e?: unknown };
  try {
    parsed = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (
    typeof parsed.b !== 'string' || !/^[0-9a-f]{32}$/.test(parsed.b) ||
    typeof parsed.a !== 'string' || !/^[a-z_]{3,40}$/.test(parsed.a) ||
    typeof parsed.v !== 'number' || !Number.isInteger(parsed.v) ||
    typeof parsed.e !== 'number'
  ) {
    return { ok: false, reason: 'malformed' };
  }
  const expected = b64url((await hmac(secret, `${payload}|${userId}`)).slice(0, 16));
  if (expected.length !== sig.length || !timingSafeEqual(expected, sig)) {
    return { ok: false, reason: 'bad_signature' };
  }
  if (parsed.e * 1000 < nowMs) return { ok: false, reason: 'expired' };
  return {
    ok: true,
    claims: { bookingId: dashed(parsed.b), action: parsed.a, stateVersion: parsed.v, expiresAtMs: parsed.e * 1000 },
  };
}

function timingSafeEqual(a: string, b: string): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** A short, stable id for "this exact button was pressed", used to apply a tap once. */
export async function bookingButtonHash(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token)));
  return b64url(digest);
}

// ── Who is told, about what ─────────────────────────────────────────────────

export type BookingWaKind =
  | 'payment_due'
  | 'inspection_choice'
  | 'job_price_ready'
  | 'booking_paid'
  | 'payment_received'
  | 'change_request'
  | 'job_done_confirm'
  | 'inspection_reminder'
  | 'visit_late'
  | 'inspection_paid'
  | 'visit_photo_ready'
  | 'info';

type Rule = { to: 'buyer' | 'vendor'; kind: BookingWaKind; urgent?: boolean };

/** The WhatsApp table in the Phase 12 doc, by booking event. */
export const BOOKING_WA_RULES: Record<string, Rule[]> = {
  booking_initialized: [{ to: 'buyer', kind: 'payment_due' }],
  inspection_fee_reminder: [{ to: 'buyer', kind: 'payment_due' }],
  skip_inspection_requested: [
    { to: 'vendor', kind: 'inspection_choice' },
    { to: 'buyer', kind: 'inspection_choice' },
  ],
  skip_inspection_agreed: [{ to: 'vendor', kind: 'inspection_choice' }],
  skip_inspection_declined: [{ to: 'buyer', kind: 'payment_due' }, { to: 'vendor', kind: 'info' }],
  skip_fixed_price_sent: [{ to: 'buyer', kind: 'job_price_ready' }],
  inspection_fee_paid: [
    { to: 'vendor', kind: 'booking_paid', urgent: true },
    { to: 'buyer', kind: 'inspection_paid', urgent: true },
  ],
  visit_done: [{ to: 'vendor', kind: 'info' }],
  job_price_sent: [{ to: 'buyer', kind: 'job_price_ready' }],
  job_counter_proposed: [{ to: 'vendor', kind: 'job_price_ready' }],
  job_counter_accepted: [{ to: 'buyer', kind: 'payment_due' }],
  job_counter_declined: [{ to: 'buyer', kind: 'job_price_ready' }],
  job_price_accepted: [{ to: 'buyer', kind: 'payment_due' }],
  balance_payment_applied: [
    { to: 'vendor', kind: 'booking_paid', urgent: true },
    { to: 'buyer', kind: 'payment_received', urgent: true },
  ],
  service_payment_applied: [
    { to: 'vendor', kind: 'booking_paid', urgent: true },
    { to: 'buyer', kind: 'payment_received', urgent: true },
  ],
  change_requested: [{ to: 'buyer', kind: 'change_request' }],
  change_approved: [{ to: 'vendor', kind: 'info' }],
  change_declined: [{ to: 'vendor', kind: 'info' }],
  change_paid: [{ to: 'vendor', kind: 'booking_paid', urgent: true }],
  vendor_marked_done: [{ to: 'buyer', kind: 'job_done_confirm' }],
  job_marked_done: [{ to: 'buyer', kind: 'job_done_confirm' }],
  job_auto_confirm_reminder: [{ to: 'buyer', kind: 'job_done_confirm' }],
  visit_time_set: [{ to: 'buyer', kind: 'inspection_reminder' }],
  visit_rescheduled: [{ to: 'buyer', kind: 'inspection_reminder' }, { to: 'vendor', kind: 'inspection_reminder' }],
  visit_change_requested: [{ to: 'buyer', kind: 'info' }, { to: 'vendor', kind: 'info' }],
  visit_change_declined: [{ to: 'buyer', kind: 'info' }, { to: 'vendor', kind: 'info' }],
  buyer_ready: [{ to: 'vendor', kind: 'info' }],
  visit_photo_requested: [{ to: 'vendor', kind: 'info' }],
  visit_photo_sent: [{ to: 'buyer', kind: 'visit_photo_ready', urgent: true }],
  visit_photo_refused: [{ to: 'vendor', kind: 'info', urgent: true }],
  // The vendor hears back too: with the code in, this is where 'Mark visit done' comes from.
  vendor_arrived: [{ to: 'buyer', kind: 'info' }, { to: 'vendor', kind: 'info' }],
  vendor_code_added: [{ to: 'vendor', kind: 'info' }],
  visit_vendor_no_show: [{ to: 'buyer', kind: 'info', urgent: true }, { to: 'vendor', kind: 'info' }],
  viewing_marked: [{ to: 'buyer', kind: 'info' }],
  viewing_confirmed: [{ to: 'vendor', kind: 'info' }],
  visit_buyer_no_show: [{ to: 'buyer', kind: 'info' }, { to: 'vendor', kind: 'info' }],
  visit_no_evidence: [{ to: 'buyer', kind: 'info', urgent: true }, { to: 'vendor', kind: 'info' }],
  visit_conflict: [{ to: 'buyer', kind: 'info', urgent: true }, { to: 'vendor', kind: 'info' }],
  priority_rebook_offered: [{ to: 'buyer', kind: 'info' }],
  visit_reminder_24h: [{ to: 'buyer', kind: 'inspection_reminder' }, { to: 'vendor', kind: 'inspection_reminder' }],
  visit_reminder_2h: [{ to: 'buyer', kind: 'inspection_reminder' }, { to: 'vendor', kind: 'inspection_reminder' }],
  visit_reminder_1h: [{ to: 'buyer', kind: 'inspection_reminder' }, { to: 'vendor', kind: 'inspection_reminder' }],
  visit_reminder_start: [{ to: 'buyer', kind: 'inspection_reminder' }, { to: 'vendor', kind: 'inspection_reminder' }],
  visit_reminder_late: [{ to: 'buyer', kind: 'visit_late' }, { to: 'vendor', kind: 'visit_late' }],
  dispute_decided: [{ to: 'buyer', kind: 'info' }, { to: 'vendor', kind: 'info' }],
  dispute_reopened: [{ to: 'buyer', kind: 'info' }, { to: 'vendor', kind: 'info' }],
  payment_refunded: [{ to: 'buyer', kind: 'info', urgent: true }],
  booking_cancelled: [{ to: 'buyer', kind: 'info' }, { to: 'vendor', kind: 'info' }],
};

/** The approved-template event behind each kind (askalert_*), as in the template event map. */
export const BOOKING_WA_TEMPLATE: Partial<Record<string, { event: string; name: string }>> = {
  'payment_due:buyer': { event: 'payment_due', name: 'askalert_payment_due' },
  'inspection_choice:buyer': { event: 'inspection_choice', name: 'askalert_inspection_choice' },
  'inspection_choice:vendor': { event: 'inspection_choice', name: 'askalert_inspection_choice' },
  'job_price_ready:buyer': { event: 'job_price_ready', name: 'askalert_job_price_ready' },
  'job_price_ready:vendor': { event: 'job_price_ready', name: 'askalert_job_price_ready' },
  // The vendor's "booking paid" and the buyer's "payment received" reuse the approved pack.
  'booking_paid:vendor': { event: 'payment_received_vendor', name: 'askalert_payment_received_vendor' },
  'payment_received:buyer': { event: 'booking_confirmed', name: 'askalert_booking_confirmed' },
  'change_request:buyer': { event: 'change_request', name: 'askalert_change_request' },
  'job_done_confirm:buyer': { event: 'job_done_confirm', name: 'askalert_job_done_confirm' },
  'inspection_reminder:buyer': { event: 'inspection_reminder', name: 'askalert_inspection_reminder' },
  'inspection_reminder:vendor': { event: 'inspection_reminder', name: 'askalert_inspection_reminder' },
  'inspection_paid:buyer': { event: 'inspection_booked', name: 'askalert_inspection_fee_receipt' },
  'visit_photo_ready:buyer': { event: 'visit_photo_ready', name: 'askalert_visit_photo_ready' },
  'visit_late:buyer': { event: 'visit_late_buyer', name: 'askalert_visit_late_buyer' },
  'visit_late:vendor': { event: 'visit_late_vendor', name: 'askalert_visit_late_vendor' },
};

/**
 * Templates whose button opens the buyer area (/app) have a vendor copy with a dynamic button that opens the vendor's own booking
 * page. The copy is used only when a super admin has marked it approved (the per-template flag, default off); until then a vendor has
 * no template for that message, because the original would open a buyer page. The copy has the same variables as the original, and no amount, budget or rate.
 */
export const VENDOR_TEMPLATE_COPY: Readonly<Record<string, { name: string; event: string }>> = {
  askalert_inspection_reminder: { name: 'askalert_inspection_reminder_vendor', event: 'inspection_reminder_vendor' },
  askalert_inspection_choice: { name: 'askalert_inspection_choice_vendor', event: 'inspection_choice_vendor' },
  askalert_job_price_ready: { name: 'askalert_job_price_ready_vendor', event: 'job_price_ready_vendor' },
};

export type BookingTemplate = { event: string; name: string };

export function bookingTemplateFor(
  kind: BookingWaKind,
  role: 'buyer' | 'vendor',
  approvedVendorCopies?: Readonly<Record<string, boolean>> | null,
): BookingTemplate | null {
  const base = BOOKING_WA_TEMPLATE[`${kind}:${role}`] ?? null;
  if (!base || role !== 'vendor') return base;
  const copy = VENDOR_TEMPLATE_COPY[base.name];
  if (!copy) return base;
  return approvedVendorCopies?.[copy.name] === true ? { event: copy.event, name: copy.name } : null;
}

export function bookingRulesFor(eventKey: string, role: 'buyer' | 'vendor'): Rule | null {
  return BOOKING_WA_RULES[eventKey]?.find((r) => r.to === role) ?? null;
}

// ── The message ─────────────────────────────────────────────────────────────

/** Reply buttons are limited to 20 characters; amounts are in the message, not on the button. */
const BUTTON_TITLE: Record<string, string> = {
  accept_job_price: 'Accept and pay',
  accept_fixed_price: 'Accept and pay',
  negotiate_job_price: 'Negotiate',
  decline_job_price: 'Decline',
  skip_inspection: 'Skip inspection',
  no_inspection_needed: 'Skip inspection',
  keep_inspection: 'Keep inspection',
  agree_skip_inspection: 'Agree, ask price',
  send_fixed_price: 'Send fixed price',
  vendor_arrive: 'Enter visit code',
  mark_visit_done: 'Mark visit done',
  mark_viewing_done: 'Viewing done',
  confirm_viewing: 'I viewed it',
  viewing_not_happened: 'It did not happen',
  send_job_price: 'Send job price',
  send_job_price_form: 'Send job price',
  accept_job_counter: 'Accept offer',
  keep_job_price: 'Keep my price',
  approve_change: 'Approve',
  decline_change: 'Decline',
  cancel_change_request: 'Cancel request',
  confirm_job_done: 'Confirm done',
  report_issue: 'Report issue',
  start_job: 'Start job',
  mark_job_done: 'Mark done',
  raise_extra_work: 'Extra work',
  reschedule: 'Reschedule',
  accept_visit_change: 'Accept new time',
  decline_visit_change: 'Keep current time',
  buyer_ready: 'I am ready',
  rate_vendor: 'Rate vendor',
};

const PAY_KEYS = new Set(['pay_inspection_fee', 'pay_balance', 'pay_service', 'pay_change_order']);

export function buttonTitle(action: BookingAction): string {
  if (PAY_KEYS.has(action.key)) {
    return `Pay ${money(action.amount_minor)}`.slice(0, 20);
  }
  return (BUTTON_TITLE[action.key] ?? secondaryLabel(action)).slice(0, 20);
}

/** Up to three buttons for the plan's next action: the action itself first, then its choices. */
export function waActions(plan: BookingPlanView): BookingAction[] {
  const next = plan.next_action;
  if (!next) return [];
  const out: BookingAction[] = [];
  const actionable = (a: BookingAction) =>
    // The check-in button goes out with the reminders, before the window opens; the server answers an early tap.
    (!a.disabled || a.key === 'vendor_arrive') && !a.key.startsWith('waiting_') && a.key !== 'vendor_in_service' && a.key !== 'payout_status'
    && !a.key.startsWith('booking_') && a.key !== 'extra_work_pending' && a.key !== 'confirm_or_dispute'
    // These need a date typed in, or are destructive: they are done in the app.
    && !['set_visit_time', 'propose_reschedule', 'cancel_visit', 'withdraw_visit_change', 'vendor_confirm_visit',
      // The itemised price and requests to change it are typed in the app.
      'revise_job_quote', 'request_quote_changes', 'remind_vendor_price', 'report_no_price', 'report_inspection_not_done', 'viewing_not_happened'].includes(a.key);
  const containers = new Set([
    'respond_skip_request', 'respond_fixed_price', 'respond_to_job_counter', 'respond_change_request',
    'confirm_or_dispute', 'vendor_in_service', 'respond_visit_change',
  ]);
  if (actionable(next) && !containers.has(next.key)) out.push(next);
  for (const s of next.secondary ?? []) if (actionable(s)) out.push(s);
  return out.slice(0, 3);
}

export type BookingMessageInput = {
  plan: BookingPlanView;
  role: 'buyer' | 'vendor';
  eventKey: string;
  event: { id: string; actor_role?: string | null; amount_minor?: number | null; meta?: Record<string, unknown> | null; at: string };
  vendorName?: string | null;
  firstName?: string | null;
  serviceName?: string | null;
  appUrl: string;
};

export type BookingMessage = {
  body: string;
  actions: BookingAction[];
  /** True when the plan has nothing for this person to do: send a plain note, no buttons. */
  infoOnly: boolean;
};

/** The price lines, taken straight from the plan; nothing is added up here. */
function breakdownLines(plan: BookingPlanView, next: BookingAction | null): string[] {
  const out: string[] = [];
  if (!next) return out;
  if (['accept_job_price', 'pay_balance'].includes(next.key) && plan.job_price_minor) {
    out.push(`Job price: ${money(plan.job_price_minor)}`);
    if ((plan.credited_fee_minor ?? 0) > 0) out.push(`Your inspection fee, credited: -${money(plan.credited_fee_minor)}`);
    out.push(`You pay: ${money(next.amount_minor ?? plan.balance_minor)}`);
  }
  return out;
}

/**
 * The event as this recipient's own plan tells it. The queued event is shared by both sides; only the buyer's plan
 * carries what they were charged.
 */
export function recipientEvent<T extends { id: string; meta?: Record<string, unknown> | null }>(plan: BookingPlanView, event: T): T {
  const own = plan.timeline?.find((e) => e.id === event.id);
  return own?.meta ? { ...event, meta: own.meta as Record<string, unknown> } : event;
}

/** What to print as the amount of this event for this recipient. */
export function recipientAmountMinor(
  plan: BookingPlanView,
  event: { id: string; amount_minor?: number | null; meta?: Record<string, unknown> | null },
  role: 'buyer' | 'vendor',
): number | null {
  const total = role === 'buyer' ? recipientEvent(plan, event).meta?.paid_total_minor : undefined;
  return typeof total === 'number' ? total : (event.amount_minor ?? null);
}

export function composeBookingMessage(input: BookingMessageInput): BookingMessage {
  const { plan, role, vendorName } = input;
  const event = recipientEvent(plan, input.event);
  const headline = eventLine({ ...event, event_key: input.eventKey }, role, vendorName ?? undefined);
  const next = plan.next_action;
  // A photo request is only about the photo, which is taken in the app and never in this chat.
  const photoOnly = role === 'vendor' && PHOTO_EVENTS.has(input.eventKey);
  const copy = next && !photoOnly ? actionCopy(plan, next) : null;
  const actions = photoOnly ? [] : waActions(plan);
  const lines: string[] = [];
  // The arrival code instruction is given once: with the code itself when the message carries it, otherwise in the action text.
  const showsArrivalCode = role === 'buyer' && Boolean(plan.arrival_code) && plan.current_stage === 'visit' && ARRIVAL_CODE_EVENTS.has(input.eventKey);
  if (input.serviceName) lines.push(serviceHeadline([{ name: input.serviceName, quantity: 1 }], input.serviceName));
  lines.push(headline);
  if (input.eventKey === 'visit_photo_requested' && role === 'vendor') {
    lines.push('', 'Open the booking in AskAlert and take the photo there. It cannot be sent in this chat.');
    lines.push(`${input.appUrl.replace(/\/$/, '')}${webLinks.vendor.booking(plan.booking_id)}`);
  }
  if (copy && next) {
    const breakdown = breakdownLines(plan, next);
    if (breakdown.length > 0) lines.push('', ...breakdown);
    else if (copy.title && !headline.includes(copy.title)) lines.push('', copy.title);
    // The app has a code box on the screen; in this chat there is a button.
    if (next.key === 'vendor_arrive') lines.push("When you arrive, tap Enter visit code and send the buyer's 4-digit code.");
    else if (copy.body && !(showsArrivalCode && /arrival code/i.test(copy.body))) lines.push(copy.body);
  }
  // The buyer's arrival code travels in the app and in this message only, never to the vendor.
  if (showsArrivalCode) {
    lines.push('', `Arrival code: ${plan.arrival_code}. Give it to the vendor when they arrive.`);
  }
  return { body: lines.join('\n'), actions, infoOnly: actions.length === 0 };
}

const PHOTO_EVENTS = new Set(['visit_photo_requested']);

const ARRIVAL_CODE_EVENTS = new Set(['inspection_fee_paid', 'visit_reminder_24h', 'visit_reminder_2h', 'visit_reminder_1h', 'visit_reminder_start']);

// ── Delivery: interactive, template, or nothing ─────────────────────────────

export type BookingDeliveryInput = {
  lastInboundAt: string | null;
  optedOutAt: string | null;
  quietHours: boolean;
  /** When this person's quiet hours end. A message held by them is judged as it will be then. */
  quietEndsAt?: Date | null;
  urgent: boolean;
  kind: BookingWaKind;
  role: 'buyer' | 'vendor';
  nowMs?: number;
  approvedVendorCopies?: Readonly<Record<string, boolean>> | null;
};

export type BookingDeliveryDecision =
  | { action: 'interactive'; notBefore?: string }
  | { action: 'template'; event: string; name: string; notBefore?: string }
  /** Nothing can carry it outside the 24-hour window: it is queued all the same, so the sender records it as not delivered. */
  | { action: 'no_template'; notBefore?: string }
  | { action: 'skip'; reason: 'opted_out' };

/**
 * Inside the 24-hour window the message is free text with buttons; outside it only the approved
 * template can go. Payment confirmations go out even in quiet hours; everything else waits until they end.
 */
export function decideBookingDelivery(input: BookingDeliveryInput): BookingDeliveryDecision {
  if (input.optedOutAt) return { action: 'skip', reason: 'opted_out' };
  const now = new Date(input.nowMs ?? Date.now());
  const at = input.quietHours && !input.urgent ? (input.quietEndsAt ?? nextQuietHoursEnd(now)) : now;
  const held = at > now ? { notBefore: at.toISOString() } : {};
  if (isWithinCustomerCareWindow(input.lastInboundAt, at)) {
    return { action: 'interactive', ...held };
  }
  const template = bookingTemplateFor(input.kind, input.role, input.approvedVendorCopies);
  if (!template) return { action: 'no_template', ...held };
  return { action: 'template', ...template, ...held };
}

/** Values for the approved template: short, display-safe, no phone numbers or addresses. */
export function bookingTemplateValues(input: {
  kind: BookingWaKind;
  plan: BookingPlanView;
  firstName?: string | null;
  vendorName?: string | null;
  serviceName?: string | null;
  amountMinor?: number | null;
  visitAt?: string | null;
}): Record<string, string> {
  const vendorFirst = (input.vendorName ?? 'Your vendor').split(' ')[0] ?? 'Your vendor';
  const amount = money(input.amountMinor ?? input.plan.next_action?.amount_minor ?? input.plan.job_price_minor ?? 0);
  const base = {
    name: (input.firstName ?? 'there').slice(0, 40),
    service: (input.serviceName ?? 'your job').slice(0, 40),
    vendor_first_name: vendorFirst.slice(0, 40),
    amount: amount.slice(0, 40),
  };
  const ref = `BK-${input.plan.booking_id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
  if (input.kind === 'booking_paid') return { booking_ref: ref, amount: base.amount };
  if (input.kind === 'visit_photo_ready') {
    return { name: base.name, vendor_first_name: base.vendor_first_name, service: base.service, booking_ref: ref };
  }
  if (input.kind === 'inspection_paid') {
    const at = input.visitAt ? new Date(input.visitAt) : null;
    const day = at ? at.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' }) : '';
    const time = at ? at.toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '';
    return {
      name: base.name,
      amount: base.amount,
      booking_ref: ref,
      service: base.service,
      vendor_first_name: base.vendor_first_name,
      visit_when: at ? `${day} at ${time}` : 'a time to be agreed with the vendor',
      // The newer text says "Visit: ...", so it needs other words when no time is set.
      visit: at ? `${day} at ${time}` : 'to be agreed with the vendor',
    };
  }
  if (input.kind === 'visit_late') {
    const at = input.visitAt ? new Date(input.visitAt) : null;
    return {
      name: base.name,
      vendor_first_name: base.vendor_first_name,
      service: base.service,
      visit_time: at ? at.toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' }) : 'the agreed time',
    };
  }
  if (input.kind === 'inspection_reminder' || input.kind === 'payment_received') {
    const when = input.visitAt ? new Date(input.visitAt) : null;
    if (input.kind === 'payment_received') {
      return {
        name: base.name,
        booking_ref: ref,
        service: base.service,
        // This is the payment for the job, not the visit: the visit date is never shown as the job date.
        date: 'the date you agree with the vendor',
        location: 'Lagos',
      };
    }
    return {
      ...base,
      visit_date: when ? when.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' }) : 'soon',
      visit_time: when ? when.toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' }) : 'the agreed time',
    };
  }
  return base;
}

// ── Outbox rows ─────────────────────────────────────────────────────────────

export type SignedButton = { id: string; title: string };

export function bookingInteractivePayload(input: {
  body: string;
  buttons: SignedButton[];
  bookingId: string;
  eventId: string;
  kind: BookingWaKind;
  templateName?: string;
  templateEvent?: string;
  templateValues?: Record<string, string>;
  /** The value of the template's button link: the buyer's request id, or the vendor's booking id. */
  templateButtonValue?: string;
}): Record<string, unknown> {
  const common = {
    channel: 'whatsapp',
    bookingId: input.bookingId,
    bookingEventId: input.eventId,
    ...(input.templateName
      ? {
          // Used by the worker only if the 24-hour window has closed by send time.
          templateName: input.templateName,
          notificationEvent: input.templateEvent,
          templateValues: input.templateValues ?? {},
          ...(input.templateButtonValue ? { templateButtonValue: input.templateButtonValue } : {}),
        }
      : {}),
  };
  if (input.buttons.length === 0) {
    return { ...common, kind: 'text', body: input.body };
  }
  return { ...common, kind: 'buttons', body: input.body, buttons: input.buttons.slice(0, 3) };
}

export function bookingTemplatePayload(input: {
  bookingId: string;
  eventId: string;
  name: string;
  event: string;
  values: Record<string, string>;
}): Record<string, unknown> {
  return {
    channel: 'whatsapp',
    kind: 'template',
    templateName: input.name,
    notificationEvent: input.event,
    templateValues: input.values,
    bookingId: input.bookingId,
    bookingEventId: input.eventId,
  };
}

/** The payment link: opens the app's checkout for this one payment. Never contains a phone number. */
export function paymentLinkPayload(input: {
  body: string;
  url: string;
  paymentId: string;
}): Record<string, unknown> {
  return {
    channel: 'whatsapp',
    kind: 'cta_url',
    body: input.body,
    displayText: 'Pay now',
    url: input.url,
    paymentId: input.paymentId,
  };
}

export function paymentCheckoutUrl(siteUrl: string, paymentId: string): string {
  return `${siteUrl.replace(/\/$/, '')}/checkout/?id=${encodeURIComponent(paymentId)}`;
}

/** What a tap on a stale or repeated button answers. */
export function staleReplyBody(latestUrl: string): string {
  return `This offer has changed. See the latest here: ${latestUrl}`;
}

/** The person's own page for the booking when it is known, otherwise the buyer's list. */
export function bookingLatestUrl(siteUrl: string, page?: string | null): string {
  const path = page && /^\/(app|vendor)\/[a-z/]+\?id=[0-9a-f-]{36}$/.test(page) ? page : '/app/requests/';
  return `${siteUrl.replace(/\/$/, '')}${path}`;
}

// ── Reading what a person typed back ────────────────────────────────────────

export type BookingInputKind = 'price' | 'counter_amount' | 'extra_work' | 'issue' | 'visit_code';

export type BookingInputParse =
  | {
      ok: true;
      amountMinor?: number;
      includesMaterials: boolean | null;
      includesTransport: boolean | null;
      conditions: string;
      /** The buyer's four-digit arrival code. */
      code?: string;
      /** 'high' when everything the screen asks for was said; 'low' means ask one question. */
      confidence: 'high' | 'low';
      question?: string;
    }
  | { ok: false; reason: 'no_amount' | 'too_short' | 'no_code' };

/** One amount, or nothing: two different amounts are asked again, never picked between. */
function amountMinorFrom(text: string): number | null {
  return readMoney(text).amountMinor;
}

function flag(text: string, topicRe: RegExp): boolean | null {
  const topic = { source: `(?:${topicRe.source})` };
  const t = text.toLowerCase();
  const re = new RegExp(`(?:no|not|without|excluding|exclude|plus|extra)\\s+(?:\\w+\\s+){0,2}${topic.source}|${topic.source}\\s+(?:not\\s+included|excluded|extra)|${topic.source}\\s+(?:is\\s+|are\\s+)?not\\b(?!\\s+only)`);
  if (re.test(t)) return false;
  const inc = new RegExp(`(?:include[sd]?|with|inclusive of|incl\\.?)\\s+(?:\\w+\\s+){0,2}${topic.source}|${topic.source}\\s+(?:is\\s+|are\\s+)?included`);
  if (inc.test(t)) return true;
  return null;
}

/**
 * Strict, no model: an amount (₦45,000, 45k, 45000), whether materials and transport are
 * included, and any conditions. If either "included" answer is missing the vendor is asked one
 * question instead of the booking guessing. The buyer's ceiling and target are never seen here.
 */
export function parseBookingInput(kind: BookingInputKind, text: string): BookingInputParse {
  const trimmed = text.trim();
  if (kind === 'visit_code') {
    // "1234", "12 34" or "code is 1234", and nothing that could be a price or a phone number.
    const digits = trimmed.replace(/(?<=\d)[\s-]+(?=\d)/g, '').match(/\d+/g) ?? [];
    return digits.length === 1 && digits[0]!.length === 4
      ? { ok: true, code: digits[0], includesMaterials: null, includesTransport: null, conditions: '', confidence: 'high' }
      : { ok: false, reason: 'no_code' };
  }
  if (kind === 'issue') {
    return trimmed.length >= 5
      ? { ok: true, includesMaterials: null, includesTransport: null, conditions: trimmed.slice(0, 500), confidence: 'high' }
      : { ok: false, reason: 'too_short' };
  }
  const amountMinor = amountMinorFrom(trimmed);
  if (amountMinor == null) return { ok: false, reason: 'no_amount' };
  if (kind === 'counter_amount') {
    return { ok: true, amountMinor, includesMaterials: null, includesTransport: null, conditions: '', confidence: 'high' };
  }
  if (kind === 'extra_work') {
    const reason = replaceAmounts(trimmed, '').replace(/^[\s,.:;-]+/, '').trim();
    return reason.length >= 5
      ? { ok: true, amountMinor, includesMaterials: null, includesTransport: null, conditions: reason.slice(0, 500), confidence: 'high' }
      : { ok: true, amountMinor, includesMaterials: null, includesTransport: null, conditions: '', confidence: 'low', question: 'What is the extra work for? Reply with a short reason.' };
  }
  const materials = flag(trimmed, /materials?|parts/);
  const transport = flag(trimmed, /transport|logistics|delivery/);
  const conditions = replaceAmounts(trimmed, '').replace(/^[\s,.:;-]+/, '').trim().slice(0, 500);
  if (materials == null) {
    return { ok: true, amountMinor, includesMaterials: null, includesTransport: transport, conditions, confidence: 'low', question: 'Does that price include materials? Reply yes or no.' };
  }
  if (transport == null) {
    return { ok: true, amountMinor, includesMaterials: materials, includesTransport: null, conditions, confidence: 'low', question: 'Does that price include transport? Reply yes or no.' };
  }
  return { ok: true, amountMinor, includesMaterials: materials, includesTransport: transport, conditions, confidence: 'high' };
}

export function yesNo(text: string): boolean | null {
  const t = text.trim().toLowerCase();
  if (/^(y|yes|yeah|yep|included|e dey|dey included|sure)\b/.test(t)) return true;
  if (/^(n|no|nope|not included|e no dey|excluded)\b/.test(t)) return false;
  return null;
}

export const BOOKING_PROMPT: Record<BookingInputKind, string> = {
  price: 'Reply with the price, and say if materials and transport are included. A voice note is fine. Example: ₦45,000, materials included, transport not.',
  counter_amount: 'Reply with the amount you can pay for this job, for example ₦38,000.',
  extra_work: 'Reply with the extra amount and the reason, for example ₦8,000 for a new pipe fitting.',
  issue: 'Tell us briefly what is wrong with the job.',
  visit_code: "Reply with the buyer's 4-digit arrival code.",
};
