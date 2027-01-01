import { fixAcronyms } from './display-label';
import { NEUTRAL_COPY, type StagedCopy } from './staged-copy';
/**
 * Booking words: the plain text for stages, actions and timeline lines.
 *
 * Shared by the app screens and the WhatsApp messages so the two channels can never use
 * different wording or different amounts. It only formats what get_booking_plan returned;
 * it never works out a price, a stage or who acts next.
 */

export type BookingAction = {
  key: string;
  purpose?: string;
  amount_minor?: number | null;
  disabled?: boolean;
  disabled_reason?: string;
  /** For answering a reschedule request. */
  change_id?: string;
  /** The visit time an action refers to. */
  visit_at?: string | null;
  secondary?: BookingAction[];
};

export type VisitChange = {
  id: string;
  proposed_by_role: 'buyer' | 'vendor';
  proposed_for: string;
  previous_at?: string | null;
  reason?: string | null;
};

export type BookingStage = {
  key: string;
  status: 'done' | 'current' | 'upcoming' | 'skipped';
  at?: string | null;
};

export type BookingEvent = {
  id: string;
  event_key: string;
  actor_role?: string | null;
  amount_minor?: number | null;
  meta?: Record<string, unknown> | null;
  at: string;
};

export type BookingChange = {
  id: string;
  status: string;
  amount_minor: number;
  reason?: string | null;
  over_cap?: boolean;
};

/** A date in Lagos time, such as "Tue 16 Dec". */
function dueDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
}

/** The part of get_booking_plan the words need. */
export type BookingPlan = {
  booking_id: string;
  quote_type?: string | null;
  current_stage: string;
  terminal?: string | null;
  state_version: number;
  inspection_skipped?: boolean;
  /** The booking ends with the viewing: no job price, and the fee is the whole charge. */
  viewing?: boolean;
  job_price_due_at?: string | null;
  job_quote?: { version: number; status: string } | null;
  skip_status?: string | null;
  inspection_fee_minor?: number | null;
  credited_fee_minor?: number | null;
  job_price_minor?: number | null;
  job_counter_minor?: number | null;
  balance_minor?: number | null;
  extra_total_minor?: number | null;
  visit_scheduled_at?: string | null;
  /** The buyer's arrival code. Only ever returned to the buyer. */
  arrival_code?: string | null;
  visit_change_count?: number;
  visit_changes_left?: number;
  visit_change?: VisitChange | null;
  arrived_at?: string | null;
  buyer_ready_at?: string | null;
  noshow_outcome?: string | null;
  checkin_grace_minutes?: number;
  vendor_marked_done_at?: string | null;
  /** When the vendor pressed Start job, and when the work was marked done. */
  job_started_at?: string | null;
  job_finished_at?: string | null;
  auto_confirm_hours?: number | null;
  auto_confirm_at?: string | null;
  auto_confirm_hours_left?: number | null;
  caller_role: 'buyer' | 'vendor' | 'admin';
  stages: BookingStage[];
  next_action: BookingAction | null;
  change_requests: BookingChange[];
  timeline: BookingEvent[];
};

// ── Words ───────────────────────────────────────────────────────────────────

/** ₦5,000 (whole naira) or ₦5,000.50; integer kobo in, never a float stored. */
export const money = (minor: number | null | undefined): string => {
  const value = minor ?? 0;
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: value % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value / 100);
};

type StageCopy = { label: string; short: string; explain: (plan: BookingPlan) => string };

/** Shown to the buyer on every viewing booking, in the app and in the payment message. */
export const RENT_NOTICE = 'Do not pay rent or deposits before viewing. AskAlert does not collect them.';

const who = (plan: BookingPlan, buyerText: string, vendorText: string): string =>
  plan.caller_role === 'vendor' ? vendorText : buyerText;

export const STAGE_COPY: Record<string, StageCopy> = {
  request_sent: {
    label: 'Request sent',
    short: 'Request',
    explain: () => 'Your request went out to verified vendors. Next, vendors send quotes.',
  },
  quotes: {
    label: 'Quotes',
    short: 'Quotes',
    explain: (p) => who(p, 'Vendors are sending quotes. You compare and choose one.', 'The buyer is comparing quotes.'),
  },
  vendor_chosen: {
    label: 'Vendor chosen',
    short: 'Chosen',
    explain: () => 'A vendor was chosen. The next step is paid on AskAlert.',
  },
  inspection_fee: {
    label: 'Inspection fee',
    short: 'Inspection',
    explain: (p) =>
      who(
        p,
        `You pay the inspection fee${p.inspection_fee_minor ? ` (${money(p.inspection_fee_minor)})` : ''}. It is credited to the job if you hire this vendor.`,
        'The buyer pays the inspection fee to confirm the visit.',
      ),
  },
  visit: {
    label: 'Visit',
    short: 'Inspection',
    explain: (p) => who(p, 'The vendor visits to see the work. They act next.', 'You visit and see the work, then mark the visit done.'),
  },
  job_price: {
    label: 'Job price',
    short: 'Inspection',
    explain: (p) => who(p, 'The vendor sends a price for the job after the visit. They act next.', 'You send the price for the job.'),
  },
  pay_balance: {
    label: 'Pay balance',
    short: 'Pay',
    explain: (p) => who(p, 'You pay the job price less your inspection fee.', 'The buyer pays the balance of the job.'),
  },
  pay: {
    label: 'Pay',
    short: 'Pay',
    explain: (p) => who(p, 'You pay for the job. You act next.', 'The buyer pays for the job.'),
  },
  service: {
    label: 'Service',
    short: 'Service',
    explain: (p) => who(p, 'The vendor does the job. They act next.', 'You do the job, then mark it done.'),
  },
  done: {
    label: 'Done',
    short: 'Done',
    explain: (p) => who(p, 'The job is complete. You can rate the vendor.', 'The job is complete and your payout follows.'),
  },
  cancelled: { label: 'Cancelled', short: 'Cancelled', explain: () => 'This booking was cancelled.' },
  expired: { label: 'Expired', short: 'Expired', explain: () => 'This booking ran out of time.' },
  disputed: { label: 'In review', short: 'In review', explain: () => 'An issue was raised. Our team is reviewing it.' },
};

/** The stages that read differently when the booking is a property viewing. */
const VIEWING_STAGE_COPY: Record<string, StageCopy> = {
  inspection_fee: {
    label: 'Viewing fee',
    short: 'Viewing',
    explain: (p) => who(p, `You pay the viewing fee${p.inspection_fee_minor ? ` (${money(p.inspection_fee_minor)})` : ''}. It is the only charge on AskAlert.`, 'The buyer pays the viewing fee to confirm the viewing.'),
  },
  visit: {
    label: 'Viewing',
    short: 'Viewing',
    explain: (p) => who(p, 'The agent shows you the property. Afterwards, tell us whether it happened.', 'You show the property. Check in with the buyer’s code.'),
  },
  done: {
    label: 'Done',
    short: 'Done',
    explain: (p) => who(p, 'The viewing is complete. You can rate the agent.', 'The viewing is complete. Your share is paid after review.'),
  },
};

export function stageCopy(key: string, viewing?: boolean): StageCopy | undefined {
  return (viewing ? VIEWING_STAGE_COPY[key] : undefined) ?? STAGE_COPY[key];
}

export function stageLabel(key: string): string {
  return STAGE_COPY[key]?.label ?? 'Step';
}

/** Six segments on a phone: the stages grouped, the status taken from the stages inside. */
export const PHONE_GROUPS: Array<{ id: string; label: string; keys: string[] }> = [
  { id: 'request', label: 'Request', keys: ['request_sent'] },
  { id: 'quotes', label: 'Quotes', keys: ['quotes', 'vendor_chosen'] },
  { id: 'inspection', label: 'Inspection', keys: ['inspection_fee', 'visit', 'job_price'] },
  { id: 'pay', label: 'Pay', keys: ['pay_balance', 'pay'] },
  { id: 'service', label: 'Service', keys: ['service'] },
  { id: 'done', label: 'Done', keys: ['done'] },
];

export type PhoneSegment = {
  id: string;
  label: string;
  status: BookingStage['status'];
  /** The stage that is tapped for the explanation: the current one inside the group, else the first. */
  stageKey: string;
};

export function phoneSegments(stages: BookingStage[], viewing = false): PhoneSegment[] {
  const byKey = new Map(stages.map((s) => [s.key, s]));
  const out: PhoneSegment[] = [];
  for (const group of PHONE_GROUPS) {
    const inside = group.keys.map((k) => byKey.get(k)).filter((s): s is BookingStage => Boolean(s));
    if (inside.length === 0) continue; // a fixed-price booking has no Inspection group
    const current = inside.find((s) => s.status === 'current');
    const status: BookingStage['status'] = current
      ? 'current'
      : inside.every((s) => s.status === 'done')
        ? 'done'
        : inside.every((s) => s.status === 'skipped')
          ? 'skipped'
          : inside.some((s) => s.status === 'done')
            ? 'current'
            : 'upcoming';
    out.push({ id: group.id, label: viewing && group.id === 'inspection' ? 'Viewing' : group.label, status, stageKey: (current ?? inside[0]!).key });
  }
  return out;
}

/** A visit time such as 'Thu 12 Dec, 10:00', always in Lagos time. */
export function visitWhen(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-NG', {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Lagos',
  });
}

const REASON_COPY: Record<string, string> = {
  visit_not_open: 'Check-in opens shortly before the visit time.',
  counter_round_used: 'You already used your one counter offer.',
  changes_already_requested: 'You asked for changes. The vendor answers next.',
  change_limit_reached: 'You have asked for changes three times.',
  extra_work_unresolved: 'Answer the extra work request first.',
  reminded_recently: 'You can remind the vendor once a day.',
  too_early_to_report: 'You can report this a day after the inspection.',
  already_reported: 'Our team is already checking this booking.',
};

export function disabledReasonText(reason: string | undefined): string {
  return (reason && REASON_COPY[reason]) || 'Not available yet.';
}

export type ActionCopy = { title: string; body: string; button?: string };

/** Title, one plain sentence and the button text for the primary action. */
/** " in 31h" / " in 40 minutes" style tail for the auto-confirm countdown; empty when there is none. */
function autoConfirmIn(plan: Pick<BookingPlan, 'auto_confirm_at' | 'auto_confirm_hours_left'>): string {
  if (!plan.auto_confirm_at || plan.auto_confirm_hours_left == null) return '';
  const hours = plan.auto_confirm_hours_left;
  return hours <= 0 ? ' very soon' : ` (auto-confirms in ${hours}h)`;
}

/** `wording` is the staged-wording dictionary for the current flag (stagedCopy(flag)); the neutral wording when left out. */
export function actionCopy(plan: BookingPlan, action: BookingAction, wording: StagedCopy = NEUTRAL_COPY): ActionCopy {
  const amount = action.amount_minor;
  const fee = money(plan.inspection_fee_minor);
  const credit = plan.credited_fee_minor ?? 0;
  switch (action.key) {
    case 'pay_inspection_fee':
      if (plan.viewing) {
        const price = money(amount ?? plan.inspection_fee_minor);
        return { title: `Pay viewing fee ${price}`, body: `This fee is for the viewing only. ${RENT_NOTICE}`, button: `Pay viewing fee ${price}` };
      }
      return {
        title: `Pay inspection fee ${money(amount ?? plan.inspection_fee_minor)}`,
        body: 'Credited to the job if you hire this vendor. If the vendor does not show up or send a job price, our team checks and refunds it when due.',
        button: `Pay inspection fee ${money(amount ?? plan.inspection_fee_minor)}`,
      };
    case 'pay_balance':
      return {
        title: `Pay job balance ${money(amount)}`,
        body: credit > 0 ? `Your ${money(credit)} inspection fee is already credited.` : 'This is the rest of the job price.',
        button: `Pay ${money(amount)}`,
      };
    case 'pay_service':
      return {
        title: `Pay ${money(amount)}`,
        body: credit > 0 ? `Your ${money(credit)} inspection fee is already credited.` : wording.payCardLine,
        button: `Pay ${money(amount)}`,
      };
    case 'pay_change_order':
      return { title: `Pay for extra work ${money(amount)}`, body: 'You approved this extra work.', button: `Pay ${money(amount)}` };
    case 'waiting_for_inspection_fee':
      return { title: 'Waiting for the inspection fee', body: 'The visit is confirmed once the buyer pays the fee.' };
    case 'waiting_for_payment':
    case 'waiting_for_balance_payment':
      return { title: 'Waiting for payment', body: 'You start once the buyer has paid.' };
    case 'waiting_for_job_price':
      return {
        title: 'The vendor confirmed the inspection is done',
        body: plan.job_price_due_at
          ? `Waiting for their job price. It is due by ${dueDay(plan.job_price_due_at)}. You get a message as soon as it is ready.`
          : 'Waiting for their job price. You get a message as soon as it is ready.',
      };
    case 'waiting_for_buyer_job_price_response':
      return { title: 'Waiting for the buyer', body: 'The buyer is looking at your job price.' };
    case 'waiting_for_service':
      return plan.job_started_at
        ? { title: 'The vendor has started the job', body: 'The time on the job is shown below.' }
        : { title: 'The vendor is on it', body: 'Your service date and chat are below.' };
    case 'waiting_for_buyer_confirmation':
      return { title: 'Waiting for the buyer to confirm', body: `Your payout follows once the job is confirmed${autoConfirmIn(plan)}.` };
    case 'waiting_for_counter_response':
      return { title: 'Waiting for the vendor to answer your offer', body: 'You will be told as soon as they answer.' };
    case 'waiting_for_skip_response':
      return { title: 'Waiting for the other side', body: 'You asked to skip the inspection. They answer next.' };
    case 'waiting_for_fixed_price':
      return { title: 'Waiting for a fixed price', body: 'Both sides agreed to skip the inspection. The vendor sends a fixed price next.' };
    case 'waiting_for_fixed_price_response':
      return { title: 'Waiting for the buyer', body: 'The buyer is looking at your fixed price.' };
    case 'respond_skip_request':
      return plan.caller_role === 'vendor'
        ? { title: 'The buyer would like to skip the inspection', body: 'Send a fixed price, or keep the inspection.' }
        : { title: 'The vendor can quote without a visit', body: 'Agree and ask for a fixed price, or keep the inspection.' };
    case 'respond_fixed_price':
      return { title: `Fixed price: pay ${money(amount)}`, body: credit > 0 ? `Your ${money(credit)} fee is credited.` : 'No inspection needed.' };
    case 'send_fixed_price':
      return { title: 'Send a fixed price', body: 'The buyer agreed to skip the inspection. Say what the price includes.', button: 'Send fixed price' };
    case 'mark_visit_done':
      return { title: 'Mark the visit done', body: 'The buyer pays the fee; the address is visible to you now.', button: 'Mark visit done' };
    case 'price_overdue_vendor':
      return { title: 'Your job price is overdue', body: 'Our team is reviewing this booking. Your payout is paused until they decide.' };
    case 'revise_job_quote':
      return plan.job_quote?.status === 'changes_requested'
        ? { title: 'The buyer asked for changes', body: 'Read what they asked for below, then edit your price.', button: 'Edit price' }
        : { title: 'Waiting for the buyer', body: 'The buyer is looking at your job price. You can still edit it.', button: 'Edit price' };
    case 'send_job_price':
    case 'send_job_price_form':
      return { title: 'Send the job price', body: 'Say what is included. The buyer sees their fee credit.', button: 'Send job price' };
    case 'accept_job_price':
      return {
        title: `Accept and pay ${money(amount ?? plan.balance_minor)}`,
        body:
          credit > 0
            ? `The vendor quotes ${money(plan.job_price_minor)}. Your ${money(credit)} inspection fee is credited, so you pay ${money(plan.balance_minor)}.`
            : `The vendor quotes ${money(plan.job_price_minor)}.`,
        button: `Accept and pay ${money(amount ?? plan.balance_minor)}`,
      };
    case 'respond_to_job_counter':
      return {
        title: `The buyer offers ${money(plan.job_counter_minor)}`,
        body: `Your job price was ${money(plan.job_price_minor)}. Accept the offer or keep your price.`,
      };
    case 'start_job':
      return { title: 'Start the job', body: 'The buyer has paid.', button: 'Start job' };
    case 'vendor_in_service':
      return plan.job_started_at
        ? { title: 'Job in progress', body: 'Mark it done when the work is finished.' }
        : { title: 'Ready to start', body: 'Tap Start job when you begin. The time on the job is counted from then.' };
    case 'mark_job_done':
      return { title: 'Mark the job done', body: 'The buyer confirms, then your payout follows.', button: 'Mark done' };
    case 'raise_extra_work':
      return { title: 'Raise extra work', body: 'Ask for more money only for work that was not in the price.', button: 'Raise extra work' };
    case 'extra_work_pending':
      return { title: 'Extra work is waiting for an answer', body: 'You can mark the job done after it is answered.' };
    case 'respond_change_request': {
      const open = plan.change_requests.find((c) => c.status === 'requested');
      return {
        title: `Extra work ${money(open?.amount_minor)}`,
        body: open?.reason ? `Reason: ${open.reason}` : 'The vendor asks for more for work that was not in the price.',
      };
    }
    case 'confirm_or_dispute':
      return { title: 'Is the job done?', body: `We confirm for you automatically unless you report an issue${autoConfirmIn(plan)}.` };
    case 'confirm_job_done':
      return { title: 'Confirm job done', body: 'Only confirm when you are happy with the work.', button: 'Confirm job done' };
    case 'mark_viewing_done':
      return { title: 'Mark the viewing done', body: 'The buyer then confirms it. Your share is paid after our team reviews it.', button: 'Mark viewing done' };
    case 'waiting_for_viewing_result':
      return { title: 'Waiting for the buyer', body: 'The buyer confirms the viewing. Your share is paid after our team reviews it.' };
    case 'confirm_viewing':
      return { title: 'How did the viewing go?', body: `One tap tells us. ${RENT_NOTICE}`, button: 'I viewed the property' };
    case 'viewing_not_happened':
      return { title: 'The viewing did not happen', body: 'Our team checks the check-in record.', button: 'The viewing did not happen' };
    case 'rate_vendor':
      if (plan.viewing) return { title: 'Rate the agent', body: 'Your rating helps other buyers.', button: 'Rate' };
      return { title: 'Rate the vendor', body: 'Your rating helps other buyers.', button: 'Rate' };
    case 'payout_status':
      return { title: 'Job complete', body: 'Your payout and receipt are on the way.' };
    case 'set_visit_time':
      return { title: 'Set the visit time', body: 'Pick the date and time you will be there. The buyer is told, and reminders follow it.', button: 'Set visit time' };
    case 'waiting_for_visit':
      return {
        title: action.visit_at ? `Visit: ${visitWhen(action.visit_at)}` : 'Waiting for the vendor to set the visit time',
        body: action.visit_at ? 'Give the vendor your arrival code when they arrive.' : 'You get a message as soon as a time is set.',
      };
    case 'buyer_ready':
      return { title: `Visit: ${visitWhen(action.visit_at)}`, body: 'Tell the vendor you are there and ready. Give them your arrival code when they arrive.', button: 'I am ready' };
    case 'vendor_arrive':
      if (plan.arrived_at) {
        return { title: "Add the buyer's code", body: 'Ask the buyer for their 4-digit arrival code and enter it in the check-in box below. You can mark the visit done after that.' };
      }
      return { title: `Visit: ${visitWhen(action.visit_at)}`, body: 'Use the check-in box below when you arrive. Ask the buyer for their 4-digit arrival code and enter it.' };
    case 'vendor_confirm_visit':
      return { title: 'Visit in progress', body: 'Mark the visit done when you have finished the inspection.' };
    case 'respond_visit_change':
      return {
        title: `New visit time asked: ${visitWhen(action.visit_at)}`,
        body: plan.visit_change?.reason ? `Reason: ${plan.visit_change.reason}` : 'Accept the new time, or keep the current one.',
      };
    case 'waiting_for_visit_change':
      return { title: `You asked for ${visitWhen(action.visit_at)}`, body: 'The other side answers next. The current time stands until they accept.' };
    case 'booking_cancelled':
      return { title: 'Booking cancelled', body: 'Nothing more to do here.' };
    case 'booking_expired':
      return { title: 'Booking expired', body: 'Nothing more to do here.' };
    case 'booking_disputed':
      return { title: 'Issue under review', body: 'Our team will contact both sides.' };
    default:
      return { title: 'Next step', body: '' };
  }
}

const ACTION_LABELS: Record<string, string> = {
  skip_inspection: 'Skip inspection',
  no_inspection_needed: 'No inspection needed',
  agree_skip_inspection: 'Agree and ask for price',
  keep_inspection: 'Keep inspection',
  accept_fixed_price: 'Accept fixed price',
  send_fixed_price: 'Send fixed price',
  reschedule: 'Reschedule',
  propose_reschedule: 'Ask to reschedule',
  cancel_visit: 'Cancel visit',
  accept_visit_change: 'Accept new time',
  decline_visit_change: 'Keep current time',
  withdraw_visit_change: 'Withdraw request',
  negotiate_job_price: 'Negotiate',
  decline_job_price: 'Decline',
  accept_job_counter: 'Accept offer',
  keep_job_price: 'Keep my price',
  revise_job_quote: 'Edit price',
  request_quote_changes: 'Ask for changes',
  remind_vendor_price: 'Remind the vendor',
  report_no_price: 'Report: no price yet',
  report_inspection_not_done: 'Inspection did not happen',
  approve_change: 'Approve',
  decline_change: 'Decline',
  cancel_change_request: 'Cancel request',
  report_issue: 'Report issue',
  confirm_job_done: 'Confirm job done',
  start_job: 'Start job',
  mark_job_done: 'Mark done',
  raise_extra_work: 'Raise extra work',
  rate_vendor: 'Rate',
  mark_visit_done: 'Mark visit done',
  mark_viewing_done: 'Mark viewing done',
  confirm_viewing: 'I viewed the property',
  viewing_not_happened: 'The viewing did not happen',
  pay_inspection_fee: 'Pay inspection fee',
};

export function secondaryLabel(action: BookingAction): string {
  if (action.key === 'accept_fixed_price') return `Accept and pay ${money(action.amount_minor)}`;
  return ACTION_LABELS[action.key] ?? 'Continue';
}

// ── Timeline ────────────────────────────────────────────────────────────────

const VENDOR_NAME = 'The vendor';

const DISPUTE_DECIDED: Record<string, string> = {
  refund_full: 'AskAlert decided: refund to the buyer, and the booking is cancelled',
  refund_partial: 'AskAlert decided: part of the money goes back to the buyer',
  split: 'AskAlert decided: the money is shared and the job ends',
  release_to_vendor: 'AskAlert decided: the vendor is paid',
  redo: 'AskAlert decided: the work will be done again',
  close: 'AskAlert closed the reported issue. Nothing changed',
};

/** One plain line per event. An unknown event gets a neutral line, never a code. */
export function eventLine(event: BookingEvent, viewer: BookingPlan['caller_role'], vendorName?: string): string {
  const v = vendorName?.trim() || VENDOR_NAME;
  const amount = event.amount_minor != null && event.amount_minor > 0 ? ` ${money(event.amount_minor)}` : '';
  const byBuyer = viewer === 'buyer' ? 'You' : 'The buyer';
  const meta = event.meta ?? {};
  // The buyer's plan says what was actually charged; a vendor's never carries these.
  const paid = viewer === 'buyer' && typeof meta.paid_total_minor === 'number' ? ` ${money(meta.paid_total_minor)}` : amount;
  const feeNote = viewer === 'buyer' && typeof meta.processing_fee_minor === 'number' && meta.processing_fee_minor > 0
    ? ` (includes a ${money(meta.processing_fee_minor)} payment processing fee)`
    : '';
  // What was sent to the buyer, with the processing fee rule in words. Only the buyer's plan carries it.
  const refunded = viewer === 'buyer' && typeof meta.refund_words === 'string' ? meta.refund_words : null;
  switch (event.event_key) {
    case 'booking_initialized':
      return 'Booking created';
    case 'vendor_chosen':
      return viewer === 'buyer' ? `You chose ${v}` : 'The buyer chose you';
    case 'inspection_fee_due':
      return `Inspection fee due${amount}`;
    case 'inspection_fee_paid':
      return `Inspection fee paid${paid}${feeNote}`;
    case 'inspection_fee_expired':
      return 'Inspection fee was not paid in time';
    case 'inspection_fee_credited':
      return `Inspection fee${amount} credited to the job`;
    case 'visit_scheduled':
      return typeof meta.scheduled_at === 'string'
        ? `Inspection scheduled for ${new Date(meta.scheduled_at).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
        : 'Inspection scheduled';
    case 'visit_done':
      return `${v} completed the visit`;
    case 'viewing_marked':
      return `${v} marked the viewing done`;
    case 'viewing_confirmed':
      return `${viewer === 'buyer' ? 'You' : 'The buyer'} confirmed the viewing`;
    case 'viewing_auto_confirmed':
      return 'Viewing confirmed automatically';
    case 'visit_photo_requested':
      return viewer === 'vendor' ? 'Send your visit photo' : `We asked ${v} for a visit photo`;
    case 'visit_photo_sent':
      return viewer === 'buyer' ? 'Photo received' : 'Photo sent';
    case 'visit_photo_refused':
      return `${viewer === 'buyer' ? 'You' : 'The buyer'} said this is not the person. AskAlert is checking`;
    case 'visit_photo_waived':
      return `${viewer === 'buyer' ? 'You' : 'The buyer'} chose to go ahead without the visit photo`;
    case 'visit_time_set':
      return typeof meta.visit_at === 'string' ? `${event.actor_role === 'vendor' ? v : 'The visit'} set the visit for ${visitWhen(meta.visit_at)}` : 'Visit time set';
    case 'visit_change_requested':
      return `${event.actor_role === 'buyer' ? byBuyer : v} asked to move the visit to ${visitWhen(typeof meta.to === 'string' ? meta.to : null)}`;
    case 'visit_rescheduled':
      return `Visit moved to ${visitWhen(typeof meta.to === 'string' ? meta.to : null)}`;
    case 'visit_change_declined':
      return 'The visit time stays the same';
    case 'visit_change_withdrawn':
      return 'The request to move the visit was withdrawn';
    case 'buyer_ready':
      return viewer === 'buyer' ? 'You said you are ready' : 'The buyer is ready';
    case 'vendor_arrived':
      return meta.proof === 'code' ? `${v} arrived and the code matched` : `${v} checked in`;
    case 'vendor_code_added':
      return `${v} added the buyer's code and it matched`;
    case 'visit_case_resolved':
      return meta.outcome === 'refund_full' ? `AskAlert reviewed the visit and approved a refund of ${refunded ?? 'the inspection fee'}`
        : meta.outcome === 'refund_partial' ? `AskAlert reviewed the visit and approved a refund of ${refunded ?? 'part of the inspection fee'}`
        : meta.outcome === 'pay_vendor' ? 'AskAlert reviewed the visit and decided it counts as booked'
        : 'AskAlert reviewed the visit and kept it open as booked';
    case 'visit_case_opened':
      if (meta.reason === 'viewing_disputed') return `${viewer === 'buyer' ? 'You' : 'The buyer'} said the viewing did not happen. AskAlert is checking`;
      return 'Nobody confirmed the visit in time. AskAlert is reviewing it and will contact you';
    case 'visit_vendor_no_show':
      return `${v} did not check in. Our team checks the refund`;
    case 'visit_buyer_no_show':
      return 'The buyer was not there when the vendor arrived';
    case 'visit_no_evidence':
    case 'visit_conflict':
      return 'We could not confirm the visit. Our team will review it and the refund';
    case 'priority_rebook_offered':
      return 'You can rebook with priority';
    case 'noshow_reviewed':
      return 'Our team reviewed the missed visit';
    case 'job_price_reminder_sent':
      return `${byBuyer} reminded the vendor about the price`;
    case 'job_price_case_opened':
      return 'AskAlert is checking this booking';
    case 'job_price_case_refunded':
      return `AskAlert approved a refund${refunded ? ` of ${refunded}` : amount}`;
    case 'job_quote_changes_requested':
      return `${viewer === 'buyer' ? 'You' : 'The buyer'} asked for price changes`;
    case 'job_price_sent':
      return `${v} sent a job price${amount}`;
    case 'job_price_accepted':
      return `${viewer === 'buyer' ? 'You' : 'The buyer'} accepted the job price${amount}`;
    case 'job_price_declined':
      return `${viewer === 'buyer' ? 'You' : 'The buyer'} declined the job price`;
    case 'job_counter_proposed':
      return `${byBuyer} offered${amount}`;
    case 'job_counter_accepted':
      return `${v} accepted the offer${amount}`;
    case 'job_counter_declined':
      return `${v} kept the original price`;
    case 'balance_payment_due':
      return `Job balance due${amount}`;
    case 'balance_payment_applied':
      return `Job balance paid${paid}${feeNote}`;
    case 'service_payment_due':
      return `Payment due${amount}`;
    case 'service_payment_applied':
      return `Payment received${paid}${feeNote}`;
    case 'inspection_skipped':
      return 'Inspection skipped';
    case 'skip_inspection_requested':
      return event.actor_role === 'buyer' ? `${byBuyer} asked to skip the inspection` : `${v} offered to skip the inspection`;
    case 'skip_inspection_agreed':
      return 'Both sides agreed to skip the inspection';
    case 'skip_inspection_declined':
      return 'The inspection stays';
    case 'skip_inspection_override':
      return 'Our team allowed skipping the inspection';
    case 'skip_fixed_price_sent':
      return `${v} sent a fixed price${amount}`;
    case 'job_started':
      return `${v} started the job`;
    case 'job_marked_done':
    case 'vendor_marked_done':
      return `${v} marked the job done`;
    case 'job_confirmed_done':
      return 'Job completed';
    case 'job_auto_confirm_reminder':
      return 'Reminder to confirm the job';
    case 'inspection_fee_reminder':
      return 'Reminder: the inspection fee is due';
    case 'no_job_price_timeout':
      return 'No job price was sent in time';
    case 'fixed_price_accepted':
      return 'Fixed price accepted';
    case 'change_review_passed':
      return 'Extra work request checked';
    case 'dispute_decided':
      return DISPUTE_DECIDED[String(meta.decision)] ?? 'AskAlert decided the reported issue';
    case 'dispute_reopened':
      return 'AskAlert is looking at the issue again';
    case 'dispute_request_fixed':
      return 'AskAlert updated this request after the decision';
    case 'job_confirmed':
    case 'buyer_confirmed':
      return `${viewer === 'buyer' ? 'You' : 'The buyer'} confirmed the job`;
    case 'job_auto_confirmed':
      return 'Job completed (confirmed automatically)';
    case 'change_requested':
      return `${v} asked for extra work${amount}`;
    case 'change_approved':
      return `${byBuyer} approved the extra work${amount}`;
    case 'change_declined':
      return `${byBuyer} declined the extra work`;
    case 'change_cancelled':
      return `${v} cancelled the extra work request`;
    case 'change_work_started':
      return 'Extra work started';
    case 'change_paid':
    case 'change_order_applied':
      return `Extra work paid${paid}${feeNote}`;
    case 'payment_refunded':
      return `Refund${refunded ? ` of ${refunded}` : amount}`;
    case 'payout_released':
      return `Payout released${amount}`;
    case 'booking_cancelled':
      return 'Booking cancelled';
    case 'booking_disputed':
      return 'An issue was raised';
    case 'visit_reminder_24h':
      return 'Reminder: the inspection is in 24 hours or less';
    case 'visit_reminder_2h':
      return 'Reminder: the inspection is in 2 hours';
    case 'visit_reminder_1h':
      return 'Reminder: the inspection is in 1 hour';
    case 'visit_reminder_start':
      return 'It is time for the inspection';
    case 'visit_reminder_late':
      return viewer === 'vendor' ? 'You have not checked in for the inspection yet' : `${v} has not checked in yet`;
    default:
      return 'Booking updated';
  }
}

/** Removes repeats: the same event twice in a row, or the same line with the same amount at the same minute. */
export function timelineLines(
  plan: BookingPlan,
  vendorName?: string,
): Array<{ id: string; text: string; at: string }> {
  const seen = new Set<string>();
  const out: Array<{ id: string; text: string; at: string }> = [];
  for (const e of plan.timeline) {
    const text = eventLine(e, plan.caller_role, vendorName);
    const key = `${text}|${e.at.slice(0, 16)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (out.length > 0 && out[out.length - 1]!.text === text && e.event_key === 'booking_updated') continue;
    out.push({ id: e.id, text, at: e.at });
  }
  return out;
}

// ── Header ──────────────────────────────────────────────────────────────────

/** 'AC servicing, 10 items': the service and the number of things, never a slug. */
export function serviceHeadline(
  services: Array<{ name: string; quantity: number; phrase?: string }> | undefined,
  fallbackTitle: string,
): string {
  if (!services || services.length === 0) return cleanTitle(fallbackTitle);
  const first = services[0]!;
  const total = services.reduce((n, s) => n + Math.max(1, s.quantity), 0);
  const extra = services.length > 1 ? ` +${services.length - 1} more` : '';
  if (first.phrase) return `${first.phrase}${extra}`;
  return total > 1 ? `${first.name}${extra}, ${total} items` : `${first.name}${extra}`;
}

/** A title that is still a slug ('home-care') becomes words. */
export function cleanTitle(title: string): string {
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(title)) return title;
  const words = title.replace(/[-_]/g, ' ');
  return fixAcronyms(words.charAt(0).toUpperCase() + words.slice(1));
}

export const INVOLVEMENT_LABEL: Record<string, string> = {
  assist: 'We help you choose',
  autopilot: 'AskAlert handles it',
  manual: 'You choose',
};

export function involvementLabel(value: string | undefined): string {
  return (value && INVOLVEMENT_LABEL[value]) || '';
}
