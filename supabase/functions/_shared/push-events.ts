/**
 * The one allowlist of push events that go through the shared gate (push-gate.ts) outside the buyer drain's own milestones.
 *
 * Only an event listed here can push. Every other notify() template, and every other directly written notice, stays in the app
 * only. The words are fixed per event: a push never carries a name, a request title, an amount, a fee, a balance, a budget or the
 * commission rate. The details stay in the app behind the tap.
 *
 * eventTypes are the notifications.event_type values that write the notice (the notify() key, or the event type a SQL writer
 * uses). mode is the mode of the person who gets it. group decides which preference group applies ('locked' always sends, even
 * with the Push master off). quietExempt events are never held by quiet hours. throttleMinutes: at most one push per person and
 * key in that time (0 = no limit). The two chat events are the exception: their
 * window is the chat_push_throttle_seconds setting (migration 211), per conversation; the minutes here only mean "limited".
 * SQL mirrors the (eventType, mode, key, throttleMinutes) columns in push_event_allowlist; a
 * verify scenario fails if the two differ.
 *
 * The buyer drain's own milestones (vendor_offer, first_quote, booking_confirmed and the rest) keep their texts in push-copy.ts and
 * never come through here: a notice written with data.milestone is the drain's, so an event cannot push twice.
 */
import type { PushText } from './push-copy.ts';

export type PushGroup = 'quotes' | 'booking' | 'messages' | 'reminders' | 'locked';
export type PushMode = 'buyer' | 'vendor';

export type PushEvent = {
  key: string;
  mode: PushMode;
  eventTypes: readonly string[];
  group: PushGroup;
  quietExempt: boolean;
  throttleMinutes: number;
  title: string;
  body: string;
  /** What writes the notice, or 'no writer' when the template exists but nothing calls it. For the report and the docs. */
  writer: string;
};

const ev = (e: PushEvent): PushEvent => e;

export const PUSH_EVENTS: readonly PushEvent[] = [
  // ---- Vendor -----------------------------------------------------------------------------------------------------------
  ev({ key: 'vendor_new_lead', mode: 'vendor', eventTypes: ['vendor_lead'], group: 'quotes', quietExempt: false, throttleMinutes: 0,
    title: 'New request', body: 'New request in your area. Open AskAlert to view it.',
    writer: 'request_deliver_match_lead (direct notice, event type vendor_lead)' }),
  // No event type of its own: push_event_enqueue picks it for a vendor_lead notice that staff matched (migration 513).
  ev({ key: 'vendor_team_lead', mode: 'vendor', eventTypes: [], group: 'quotes', quietExempt: false, throttleMinutes: 0,
    title: 'Matched by the AskAlert team', body: 'Our team matched you with a request. Open AskAlert to view it.',
    writer: 'supply_send_team_lead (direct notice, event type vendor_lead with team_match)' }),
  ev({ key: 'vendor_quote_chosen', mode: 'vendor', eventTypes: ['quote_accepted'], group: 'quotes', quietExempt: true, throttleMinutes: 0,
    title: 'Quote chosen', body: 'A buyer chose your quote. Open AskAlert for the next step.',
    writer: 'booking notice to the vendor (direct notice, event type quote_accepted)' }),
  ev({ key: 'vendor_booking_confirmed', mode: 'vendor', eventTypes: ['booking.paid'], group: 'booking', quietExempt: true, throttleMinutes: 0,
    title: 'Booking confirmed', body: 'A booking is confirmed. Open AskAlert for the details.',
    writer: 'notify booking.paid' }),
  ev({ key: 'vendor_payment_received', mode: 'vendor', eventTypes: ['payment_confirmed', 'booking_change_paid'], group: 'booking', quietExempt: true, throttleMinutes: 0,
    title: 'Payment received', body: 'A payment was received. Open AskAlert to see it.',
    writer: 'notify_vendor_booking_event payment_confirmed; notify booking_change_paid' }),
  ev({ key: 'vendor_payout_update', mode: 'vendor', eventTypes: ['payout.scheduled', 'payout.processing', 'payout.paid', 'payout.failed', 'payout.held', 'payout.below_minimum'], group: 'booking', quietExempt: false, throttleMinutes: 0,
    title: 'Payout update', body: 'There is an update on a payout. Open AskAlert to read it.',
    writer: 'notify payout.scheduled, payout.processing, payout.paid, payout.failed, payout.held' }),
  ev({ key: 'vendor_message', mode: 'vendor', eventTypes: ['chat_message'], group: 'messages', quietExempt: false, throttleMinutes: 5,
    title: 'New message', body: 'You have a new message. Open AskAlert to read it.',
    writer: 'conversation_notify_relay (direct notice, event type chat_message)' }),
  ev({ key: 'vendor_visit', mode: 'vendor', eventTypes: ['inspection_assigned', 'visit_rem_vendor_m1440', 'visit_rem_vendor_m120', 'visit_rem_vendor_m60', 'visit_rem_vendor_p0'], group: 'reminders', quietExempt: true, throttleMinutes: 0,
    title: 'Visit coming up', body: 'A visit is coming up. Open AskAlert for the time.',
    writer: 'admin_reassign_inspection (inspection_assigned); visit reminder job (visit_rem_vendor_*, built keys)' }),
  ev({ key: 'vendor_dispute', mode: 'vendor', eventTypes: ['job_price_case_vendor', 'viewing_disputed_vendor', 'visit_photo_refused_vendor', 'visit_resolved_refund_vendor', 'visit_resolved_part_vendor', 'visit_resolved_paid_vendor', 'visit_resolved_open_vendor'], group: 'booking', quietExempt: true, throttleMinutes: 0,
    title: 'Needs your attention', body: 'A dispute needs your attention. Open AskAlert to respond.',
    writer: 'notify job_price_case_vendor, viewing_disputed_vendor, visit_photo_refused_vendor; admin visit case decision (visit_resolved_*_vendor, built keys)' }),
  ev({ key: 'vendor_two_parts', mode: 'vendor', eventTypes: ['booking.two_parts'], group: 'booking', quietExempt: false, throttleMinutes: 0,
    title: 'This job is paid in two parts', body: 'The buyer paid and chose when each part is released. Open AskAlert to see it.',
    writer: 'announce_split' }),
  ev({ key: 'vendor_part_agreed', mode: 'vendor', eventTypes: ['payout.part_agreed'], group: 'booking', quietExempt: false, throttleMinutes: 0,
    title: 'The buyer agreed', body: 'The buyer agreed that a part of the job is ready.',
    writer: 'buyer_part_ok' }),
  ev({ key: 'vendor_dispute_update', mode: 'vendor', eventTypes: ['booking_disputed', 'booking_dispute_resolved', 'booking_dispute_reopened', 'booking_appeal_decided'], group: 'locked', quietExempt: true, throttleMinutes: 0,
    title: 'Dispute update', body: 'There is an update on a dispute. Open AskAlert to read it.',
    writer: 'notify booking_disputed, booking_dispute_resolved, booking_dispute_reopened, booking_appeal_decided' }),
  ev({ key: 'vendor_support_reply', mode: 'vendor', eventTypes: ['support_case_reply'], group: 'messages', quietExempt: false, throttleMinutes: 5,
    title: 'Support reply', body: 'You have a reply from support. Open AskAlert to read it.',
    writer: 'notify support_case_reply' }),
  ev({ key: 'vendor_account_status', mode: 'vendor', eventTypes: ['vendor_status', 'vendor.approved', 'vendor.needs_info', 'vendor.rejected', 'vendor_bank_approved', 'vendor_bank_rejected', 'vendor_bank_changed', 'vendor_bank_not_me'], group: 'locked', quietExempt: true, throttleMinutes: 10,
    title: 'Account update', body: 'Your account status changed. Open AskAlert to see it.',
    writer: 'vendor_status_notify trigger (vendor_status); admin_review_vendor via notify (vendor.*); bank review via notify (vendor_bank_*)' }),
  ev({ key: 'vendor_plan_notice', mode: 'vendor', eventTypes: ['plan.notice'], group: 'reminders', quietExempt: false, throttleMinutes: 0,
    title: 'About your plan', body: 'There is something new about your plan. Open AskAlert to see it.',
    writer: 'plan_run_reminders (migration 374) -> notify plan.notice, once per stage' }),

  // ---- Buyer (added; the drain's own milestones are not listed here) --------------------------------------------------
  ev({ key: 'buyer_match_offer', mode: 'buyer', eventTypes: ['match.offer'], group: 'quotes', quietExempt: false, throttleMinutes: 0,
    title: 'Not hearing back?', body: 'Ask our team to match you with a vendor. Open AskAlert to ask.',
    writer: 'manual_match_watch -> notify match.offer, once per request' }),
  // Staff use the same app with their own account; there is no push from the admin app.
  ev({ key: 'staff_match_waiting', mode: 'buyer', eventTypes: ['staff.match_waiting'], group: 'locked', quietExempt: false, throttleMinutes: 60,
    title: 'A request needs a match', body: 'Open Requests in the AskAlert admin app.',
    writer: 'manual_match_tell_staff -> notify staff.match_waiting' }),
  ev({ key: 'buyer_plan_notice', mode: 'buyer', eventTypes: ['plan.notice'], group: 'reminders', quietExempt: false, throttleMinutes: 0,
    title: 'About your plan', body: 'There is something new about your plan. Open AskAlert to see it.',
    writer: 'plan_run_reminders (migration 374) -> notify plan.notice, once per stage' }),
  ev({ key: 'buyer_payment_confirmed', mode: 'buyer', eventTypes: ['payment.receipt', 'payment.confirmed'], group: 'booking', quietExempt: true, throttleMinutes: 0,
    title: 'Payment confirmed', body: 'Your payment went through. Open AskAlert to see your receipt.',
    writer: 'service_confirm_payment_verified (webhook, sweeper and return page all end in it) -> notify payment.receipt or payment.confirmed, deduped by payment id' }),
  ev({ key: 'buyer_vendor_message', mode: 'buyer', eventTypes: ['chat_message'], group: 'messages', quietExempt: false, throttleMinutes: 5,
    title: 'New message', body: 'You have a new message. Open AskAlert to read it.',
    writer: 'conversation_notify_relay (direct notice, event type chat_message)' }),
  ev({ key: 'buyer_support_reply', mode: 'buyer', eventTypes: ['support_case_reply'], group: 'messages', quietExempt: false, throttleMinutes: 5,
    title: 'Support reply', body: 'You have a reply from support. Open AskAlert to read it.',
    writer: 'notify support_case_reply' }),
  ev({ key: 'buyer_refund_update', mode: 'buyer', eventTypes: ['payment.refund', 'visit_resolved_refund_buyer', 'visit_resolved_part_buyer'], group: 'locked', quietExempt: true, throttleMinutes: 0,
    title: 'Refund update', body: 'There is an update on your refund. Open AskAlert to read it.',
    writer: 'notify payment.refund; admin visit case decision (visit_resolved_refund_buyer, visit_resolved_part_buyer, built keys)' }),
  ev({ key: 'buyer_part_ready', mode: 'buyer', eventTypes: ['payout.part_ready'], group: 'booking', quietExempt: false, throttleMinutes: 0,
    title: 'Is this part done?', body: 'The vendor says a part of the job is ready. Open AskAlert to check it and answer.',
    writer: 'vendor_part_ready' }),
  ev({ key: 'buyer_dispute_update', mode: 'buyer', eventTypes: ['booking_disputed', 'booking_dispute_resolved', 'booking_dispute_reopened', 'booking_appeal_decided', 'job_price_case_buyer', 'visit_resolved_paid_buyer', 'visit_resolved_open_buyer'], group: 'locked', quietExempt: true, throttleMinutes: 0,
    title: 'Dispute update', body: 'There is an update on your dispute. Open AskAlert to read it.',
    writer: 'notify booking_disputed, booking_dispute_resolved, booking_dispute_reopened, booking_appeal_decided, job_price_case_buyer; admin visit case decision (visit_resolved_paid_buyer, visit_resolved_open_buyer, built keys)' }),
  ev({ key: 'buyer_visit_changed', mode: 'buyer', eventTypes: ['visit_rescheduled', 'visit_change_requested', 'visit_change_declined'], group: 'booking', quietExempt: false, throttleMinutes: 0,
    title: 'Visit time changed', body: 'Your visit time changed. Open AskAlert to see it.',
    writer: 'notify visit_rescheduled, visit_change_requested, visit_change_declined' }),
  ev({ key: 'buyer_visit_no_show', mode: 'buyer', eventTypes: ['visit_vendor_no_show'], group: 'booking', quietExempt: true, throttleMinutes: 0,
    title: 'Visit did not happen', body: 'A visit did not go ahead. Open AskAlert for the next step.',
    writer: 'no writer (the template visit_vendor_no_show exists and nothing calls it)' }),
  ev({ key: 'buyer_visit_reminder', mode: 'buyer', eventTypes: ['visit_rem_buyer_m1440', 'visit_rem_buyer_m120', 'visit_rem_buyer_m60', 'visit_rem_buyer_p0', 'visit_reminder_fallback'], group: 'reminders', quietExempt: true, throttleMinutes: 0,
    title: 'Visit coming up', body: 'A visit is coming up. Open AskAlert for the time.',
    writer: 'visit reminder job (visit_rem_buyer_*, built keys); notify visit_reminder_fallback' }),
];

/** The allowlist entry for a notice, or null: every notice not found here stays in the app only. */
export function pushEventFor(eventType: string | null | undefined, mode: PushMode): PushEvent | null {
  if (!eventType) return null;
  return PUSH_EVENTS.find((e) => e.mode === mode && e.eventTypes.includes(eventType)) ?? null;
}

export function pushEventByKey(key: string | null | undefined): PushEvent | null {
  return key ? PUSH_EVENTS.find((e) => e.key === key) ?? null : null;
}

export function pushEventText(event: PushEvent): PushText {
  return { title: event.title, body: event.body };
}

/**
 * The notification tag for a chat push: one per conversation, so a device shows one notification for it instead of a stack. The
 * service worker replaces the older one and alerts again. Null for every other push.
 */
export function pushTag(key: string | null | undefined, data: Record<string, unknown> | null | undefined): string | null {
  const conversation = data?.conversation_id;
  const chat = key === 'buyer_vendor_message' || key === 'vendor_message';
  return chat && typeof conversation === 'string' && conversation ? `chat:${conversation}` : null;
}

/** A kind the database already maps to the event's group, so the one preference check serves every group. */
export const GROUP_KIND: Readonly<Record<Exclude<PushGroup, 'locked'>, string>> = {
  quotes: 'first_quote',
  booking: 'booking',
  messages: 'chat_message',
  reminders: 'visit_reminder',
};
