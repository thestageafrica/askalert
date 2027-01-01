/**
 * Prompt 134: button taps and typed answers for a booking, on the inbound side.
 *
 * A tap carries a signed token (booking id, action, state version). The server checks it, then
 * the same function the app uses runs. An old or repeated button answers "This offer has
 * changed" with a link and changes nothing. Free text only counts while the person is in the
 * middle of a question we asked ("reply with the price"); otherwise it goes to chat or the agent
 * as before and never changes a booking by itself.
 *
 * Nothing here logs names, phone numbers or message text.
 */
import {
  BOOKING_PROMPT,
  bookingButtonHash,
  bookingLatestUrl,
  isBookingButtonId,
  maskContactDetails,
  parseBookingInput,
  paymentCheckoutUrl,
  staleReplyBody,
  verifyBookingButton,
  yesNo,
  type BookingInputKind,
} from '@askalert/channels';
import { money, webLinks } from '@askalert/core';

/** `page` is where this person sees the booking: the vendor's booking page or the buyer's request page. */
export type BookingApplyResult = { page?: string } & (
  | { status: 'ok' }
  | { status: 'duplicate' }
  | { status: 'stale' }
  | { status: 'app_only' }
  | { status: 'needs_input'; prompt: BookingInputKind }
  | { status: 'checked_in' }
  | { status: 'wrong_code'; tries_left: number }
  | { status: 'code_locked' }
  | { status: 'too_early' }
  | { status: 'payment'; payment: { payment_id: string; amount_minor: number; label?: string } }
  | { status: 'error'; code: string });

export type BookingApplyInput = {
  userId: string;
  bookingId: string;
  action: string;
  stateVersion: number;
  tokenHash: string;
  input?: {
    amount_minor?: number;
    text?: string;
    includes_materials?: boolean;
    includes_transport?: boolean;
    code?: string;
  };
};

type PendingInput = {
  bookingId: string;
  action: string;
  stateVersion: number;
  tokenHash: string;
  page?: string;
  prompt: BookingInputKind;
  expiresAtMs: number;
  /** Set while we wait for a yes or no to the one clarifying question. */
  partial?: { amountMinor?: number; includesMaterials: boolean | null; includesTransport: boolean | null; conditions: string; ask: 'materials' | 'transport' };
};

export type BookingInboundDeps = {
  secret: string;
  siteUrl: string;
  apply: (input: BookingApplyInput) => Promise<BookingApplyResult>;
  getPending: (identityId: string) => Promise<{ kind: string; payload: Record<string, unknown> } | null>;
  setPending: (identityId: string, kind: string, payload: Record<string, unknown>) => Promise<void>;
  clearPending: (identityId: string) => Promise<void>;
  nowMs?: () => number;
  /** What this payment costs with the processing fee, by method. Null or absent: no fee line is shown. */
  fees?: (paymentId: string) => Promise<{ localTotalMinor: number; internationalTotalMinor: number | null; refundLine?: string | null } | null>;
  /** Vendor quoting. Absent means the quote buttons are left to the old path. */
  quote?: {
    options: (userId: string, leadId: string) => Promise<QuoteOptions>;
    send: (input: QuoteSendInput) => Promise<{ status: string; code?: string; min_minor?: number; max_minor?: number }>;
  };
};

export type QuoteOptions =
  | { status: 'ok'; allow_fixed: boolean; allow_inspection: boolean; fee_min_minor: number; fee_max_minor: number; fee_default_minor: number }
  | { status: 'error'; code: string };

export type QuoteSendInput = {
  userId: string;
  leadId: string;
  type: 'fixed' | 'inspection';
  amountMinor: number;
  breakdown: Record<string, unknown>;
  tokenHash: string;
};

export type BookingReply =
  | { kind: 'text'; body: string }
  | { kind: 'buttons'; body: string; buttons: { id: string; title: string }[] }
  | { kind: 'cta_url'; body: string; displayText: string; url: string }
  | { kind: 'list'; body: string; buttonLabel: string; rows: { id: string; title: string }[] };

export const BOOKING_PENDING_KIND = 'booking_input';
const PENDING_TTL_MS = 30 * 60 * 1000;
const MAX_TRIES = 3;
/** The quote step waits 10 minutes, and one reminder for text that is not an amount. */
const QUOTE_TTL_MS = 10 * 60 * 1000;
const QUOTE_MAX_TRIES = 2;

const text = (body: string): BookingReply => ({ kind: 'text', body });
const leadUrl = (deps: BookingInboundDeps, leadId: string): string => `${deps.siteUrl.replace(/\/$/, '')}${webLinks.vendor.lead(leadId)}`;

async function outcomeReplies(result: BookingApplyResult, deps: BookingInboundDeps): Promise<BookingReply[]> {
  const latest = bookingLatestUrl(deps.siteUrl, result.page);
  switch (result.status) {
    case 'ok':
      return [text('Done. We have told the other side.')];
    case 'payment': {
      const url = paymentCheckoutUrl(deps.siteUrl, result.payment.payment_id);
      const fees = (await deps.fees?.(result.payment.payment_id)) ?? null;
      const feeLine = fees
        ? `\nWith the payment processing fee, the total is ${money(fees.localTotalMinor)} for a local payment${fees.internationalTotalMinor === null ? '' : ` or ${money(fees.internationalTotalMinor)} with an international card`}.${fees.refundLine ? ` ${fees.refundLine}` : ''}`
        : '';
      return [
        {
          kind: 'cta_url',
          body: `Pay ${money(result.payment.amount_minor)}${result.payment.label ? ` for ${result.payment.label.toLowerCase()}` : ''}. This link is for this payment only and stops working once it is paid or replaced.${feeLine}\nThe refund rules are on that page, above the Pay button. Terms: ${deps.siteUrl.replace(/\/$/, '')}/terms/`,
          displayText: 'Pay now',
          url,
        },
      ];
    }
    case 'duplicate':
    case 'stale':
      return [text(staleReplyBody(latest))];
    case 'app_only':
      return [text(`Please do this in the app: ${latest}`)];
    case 'needs_input':
      return [text(BOOKING_PROMPT[result.prompt])];
    case 'checked_in':
      return [text('You are checked in and the code matched. Tap Mark visit done in the next message when you finish.')];
    case 'wrong_code':
      return [text(`That code does not match. ${result.tries_left} tr${result.tries_left === 1 ? 'y' : 'ies'} left. Ask the buyer and send it again.`)];
    case 'code_locked':
      return [text(`Too many wrong codes. Message the buyer in the app: ${latest}`)];
    case 'too_early':
      return [text('Check-in is not open yet. Tap the button again when you arrive, close to the visit time.')];
    case 'error':
      if (result.code === 'visit_photo_required') {
        return [text(`Send your visit photo first. Take it on the booking: ${latest}`)];
      }
      return [text(`That did not go through. You can try again in the app: ${latest}`)];
    default:
      return [text(`That did not go through. You can try again in the app: ${latest}`)];
  }
}

/** A tap on a booking button. Returns the replies to send, or null when this is not a booking button. */
export async function handleBookingButton(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; replyId: string },
): Promise<BookingReply[] | null> {
  if (!isBookingButtonId(input.replyId)) return null;
  const now = deps.nowMs?.() ?? Date.now();
  const verified = await verifyBookingButton(deps.secret, input.userId, input.replyId, now);
  if (!verified.ok) {
    return [text(staleReplyBody(bookingLatestUrl(deps.siteUrl)))];
  }
  const { claims } = verified;
  const tokenHash = await bookingButtonHash(input.replyId);
  const result = await deps.apply({
    userId: input.userId,
    bookingId: claims.bookingId,
    action: claims.action,
    stateVersion: claims.stateVersion,
    tokenHash,
  });
  if (result.status === 'needs_input') {
    const pending: PendingInput = {
      bookingId: claims.bookingId,
      action: claims.action,
      stateVersion: claims.stateVersion,
      tokenHash,
      page: result.page,
      prompt: result.prompt,
      expiresAtMs: now + PENDING_TTL_MS,
    };
    await deps.setPending(input.identityId, BOOKING_PENDING_KIND, { ...pending, tries: 0 });
  }
  return outcomeReplies(result, deps);
}

/**
 * A typed (or transcribed) answer. Only meaningful while a booking question is open.
 * Returns null when there is no open question, so the message goes where it always went.
 */
export async function handleBookingText(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; text: string; wamid: string },
): Promise<BookingReply[] | null> {
  const row = await deps.getPending(input.identityId);
  if (!row || row.kind !== BOOKING_PENDING_KIND) return null;
  const now = deps.nowMs?.() ?? Date.now();
  const p = row.payload as unknown as PendingInput & { tries?: number };
  if (!p.bookingId || !p.action || typeof p.expiresAtMs !== 'number' || p.expiresAtMs < now) {
    await deps.clearPending(input.identityId);
    return null;
  }
  const tries = (p.tries ?? 0) + 1;

  // Answer to the one clarifying question.
  if (p.partial) {
    const answer = yesNo(input.text);
    if (answer == null) {
      return retry(deps, input.identityId, p, tries, 'Please reply yes or no.');
    }
    const partial = { ...p.partial };
    if (partial.ask === 'materials') partial.includesMaterials = answer;
    else partial.includesTransport = answer;
    if (partial.includesMaterials == null) partial.ask = 'materials';
    else if (partial.includesTransport == null) partial.ask = 'transport';
    if (partial.includesMaterials == null || partial.includesTransport == null) {
      await deps.setPending(input.identityId, BOOKING_PENDING_KIND, { ...p, partial, tries });
      return [text(partial.ask === 'materials' ? 'Does that price include materials? Reply yes or no.' : 'Does that price include transport? Reply yes or no.')];
    }
    return finish(deps, input, p, {
      amount_minor: partial.amountMinor,
      includes_materials: partial.includesMaterials,
      includes_transport: partial.includesTransport,
      text: partial.conditions,
    });
  }

  const parsed = parseBookingInput(p.prompt, input.text);
  if (!parsed.ok) {
    return retry(deps, input.identityId, p, tries, BOOKING_PROMPT[p.prompt]);
  }
  if (parsed.confidence === 'low' && parsed.question) {
    if (p.prompt === 'price') {
      const ask = parsed.includesMaterials == null ? 'materials' : 'transport';
      await deps.setPending(input.identityId, BOOKING_PENDING_KIND, {
        ...p,
        tries,
        partial: {
          amountMinor: parsed.amountMinor,
          includesMaterials: parsed.includesMaterials,
          includesTransport: parsed.includesTransport,
          conditions: parsed.conditions,
          ask,
        },
      });
    } else {
      // Extra work with no reason: ask once more for the reason.
      await deps.setPending(input.identityId, BOOKING_PENDING_KIND, { ...p, tries });
    }
    return [text(parsed.question)];
  }
  if (p.prompt === 'visit_code') {
    const replies = await finish(deps, input, p, { code: parsed.code });
    // A wrong code keeps the question open, so the next message is read as the code again.
    if (replies.length === 1 && replies[0]?.kind === 'text' && replies[0].body.startsWith('That code does not match')) {
      await deps.setPending(input.identityId, BOOKING_PENDING_KIND, { ...p, tries: 0 });
    }
    return replies;
  }
  return finish(deps, input, p, {
    amount_minor: parsed.amountMinor,
    includes_materials: parsed.includesMaterials ?? false,
    includes_transport: parsed.includesTransport ?? false,
    text: parsed.conditions,
  });
}

async function retry(
  deps: BookingInboundDeps,
  identityId: string,
  p: PendingInput,
  tries: number,
  message: string,
): Promise<BookingReply[]> {
  if (tries >= MAX_TRIES) {
    await deps.clearPending(identityId);
    return [text(`We could not read that. You can finish in the app: ${bookingLatestUrl(deps.siteUrl, p.page)}`)];
  }
  await deps.setPending(identityId, BOOKING_PENDING_KIND, { ...p, tries });
  return [text(message)];
}

async function finish(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; wamid: string },
  p: PendingInput,
  fields: NonNullable<BookingApplyInput['input']>,
): Promise<BookingReply[]> {
  await deps.clearPending(input.identityId);
  const result = await deps.apply({
    userId: input.userId,
    bookingId: p.bookingId,
    action: p.action,
    stateVersion: p.stateVersion,
    // One message applies once, even if the webhook is delivered twice.
    tokenHash: `${p.tokenHash}:in:${input.wamid}`,
    input: fields,
  });
  return outcomeReplies(result, deps);
}

// ---------------------------------------------------------------------------
// Vendor quoting: Quote -> (Send quote | Inspection offer) -> typed or spoken answer.
// The buyer's ceiling and target are never read here, and no model is involved.
// ---------------------------------------------------------------------------
export const QUOTE_PENDING_KIND = 'vendor_quote_input';
const QUOTE_ID = /^lead:(quote|qtype:(fixed|inspection)):([0-9a-f-]{36})$/i;

type QuotePending = {
  leadId: string;
  type: 'fixed' | 'inspection';
  expiresAtMs: number;
  tries: number;
  /** Inspection offer steps: fee, then a day, then a time, then an optional note. Absent for a fixed quote. */
  step?: 'fee' | 'day' | 'time' | 'note';
  feeMinor?: number;
  day?: string;
  visitAt?: string;
  /** Set while we wait for the one clarifying answer. */
  partial?: { amountMinor: number; conditions: string; earliest: string };
};

export function isQuoteButtonId(id: string): boolean {
  return QUOTE_ID.test(id.trim());
}

const money0 = (minor: number) => money(minor);

/** The refusal for a fee outside the limits. The web app says the same words (vendor-quotes-remote.ts). */
export const feeRangeMessage = (minMinor: number, maxMinor: number): string =>
  `The inspection fee must be between ${money0(minMinor)} and ${money0(maxMinor)}.`;

function quotePrompt(type: 'fixed' | 'inspection', opts: Extract<QuoteOptions, { status: 'ok' }>): string {
  return type === 'fixed'
    ? 'Reply with your price, and say if materials and transport are included, and when you can start. A voice note is fine. Example: ₦45,000, materials included, transport not, can start tomorrow.'
    : `Reply with your inspection fee, between ${money0(opts.fee_min_minor)} and ${money0(opts.fee_max_minor)}. Example: ${money0(opts.fee_default_minor)}. Next you pick the visit day and time.`;
}

const EARLIEST = /\b(today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:in|within)\s+\d+\s+(?:hour|day|week)s?|next week|this week|this weekend)\b/i;


// ---------------------------------------------------------------------------
// Inspection offer, in steps: fee, visit day (next 7 days), visit time (Lagos time, none in the past), optional note.
// It ends in the same record as the web Inspection offer: the fee as the amount and breakdown.visitAt as the visit time.
// ---------------------------------------------------------------------------
const STEP_ID = /^(qday|qtime|qnote):([0-9a-f-]{36}|skip:[0-9a-f-]{36}):?([0-9-]*)$/i;
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Visit slots, on the hour, Lagos time. Ten rows is the most a WhatsApp list holds. */
const SLOT_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const NOTE_MAX = 300;

function lagosDate(ms: number): { key: string; label: string } {
  const d = new Date(ms + LAGOS_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    key: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    label: `${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]}`,
  };
}

function slotMs(day: string, hour: number): number {
  return Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00+01:00`);
}

function hourLabel(hour: number): string {
  return `${hour % 12 === 0 ? 12 : hour % 12}:00 ${hour < 12 ? 'AM' : 'PM'}`;
}

function dayList(leadId: string, nowMs: number, intro: string): BookingReply {
  const rows = Array.from({ length: 7 }, (_, i) => {
    const { key, label } = lagosDate(nowMs + i * 24 * 60 * 60 * 1000);
    return { id: `qday:${leadId}:${key}`, title: i === 0 ? `Today, ${label}` : i === 1 ? `Tomorrow, ${label}` : label };
  });
  return { kind: 'list', body: intro, buttonLabel: 'Pick a day', rows };
}

function timeList(leadId: string, day: string, nowMs: number): BookingReply | null {
  const rows = SLOT_HOURS.filter((h) => slotMs(day, h) > nowMs).map((h) => ({ id: `qtime:${leadId}:${day}-${String(h).padStart(2, '0')}`, title: hourLabel(h) }));
  if (rows.length === 0) return null;
  return { kind: 'list', body: 'What time can you visit? Times are Lagos time.', buttonLabel: 'Pick a time', rows };
}

const NOTE_PROMPT = 'Add a note for the buyer if you like, for example what to have ready. Or tap Skip.';
const noteButtons = (leadId: string): BookingReply => ({ kind: 'buttons', body: NOTE_PROMPT, buttons: [{ id: `qnote:skip:${leadId}`, title: 'Skip' }] });

/** A tap on a day, a time or Skip in the inspection offer steps. Null when the id is not one of those. */
async function handleQuoteStepTap(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; replyId: string; wamid?: string },
): Promise<BookingReply[] | null> {
  const m = STEP_ID.exec(input.replyId.trim());
  if (!m || !deps.quote) return null;
  const row = await deps.getPending(input.identityId);
  const now = deps.nowMs?.() ?? Date.now();
  const p = row && row.kind === QUOTE_PENDING_KIND ? (row.payload as unknown as QuotePending) : null;
  if (!p || p.type !== 'inspection' || p.expiresAtMs < now) {
    if (p) await deps.clearPending(input.identityId);
    return [text('That offer has timed out. Tap Quote on the lead to start again.')];
  }
  const kind = m[1]!.toLowerCase();
  const leadPart = m[2]!;
  const leadId = leadPart.startsWith('skip:') ? leadPart.slice(5) : leadPart;
  if (leadId !== p.leadId) return [text('That is not the offer you are working on. Tap Quote on the lead to start again.')];
  const keep = { ...p, expiresAtMs: now + QUOTE_TTL_MS };

  if (kind === 'qday' && p.step === 'day') {
    const day = m[3]!;
    const allowed = Array.from({ length: 7 }, (_, i) => lagosDate(now + i * 24 * 60 * 60 * 1000).key);
    if (!allowed.includes(day)) return [dayList(p.leadId, now, 'Pick a day from the list.')];
    const times = timeList(p.leadId, day, now);
    if (!times) return [dayList(p.leadId, now, 'No time is left on that day. Pick another day.')];
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...keep, step: 'time', day });
    return [times];
  }
  if (kind === 'qtime' && p.step === 'time' && p.day) {
    const hour = Number(m[3]!.slice(-2));
    if (!m[3]!.startsWith(p.day) || !SLOT_HOURS.includes(hour)) return [text('Pick a time from the list.')];
    if (slotMs(p.day, hour) <= now) {
      const times = timeList(p.leadId, p.day, now);
      return times ? [{ ...times, body: 'That time has passed. Pick a later time.' }] : [dayList(p.leadId, now, 'That time has passed. Pick another day.')];
    }
    const visitAt = new Date(slotMs(p.day, hour)).toISOString();
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...keep, step: 'note', visitAt });
    return [noteButtons(p.leadId)];
  }
  if (kind === 'qnote' && p.step === 'note' && p.feeMinor != null && p.visitAt) {
    return sendInspectionOffer(deps, { userId: input.userId, identityId: input.identityId, wamid: input.wamid ?? 'tap' }, p, '');
  }
  return [text('That step is no longer open. Tap Quote on the lead to start again.')];
}

async function sendInspectionOffer(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; wamid: string },
  p: QuotePending,
  note: string,
): Promise<BookingReply[]> {
  if (new Date(p.visitAt ?? '').getTime() <= (deps.nowMs?.() ?? Date.now())) {
    const now = deps.nowMs?.() ?? Date.now();
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...p, step: 'day', day: undefined, visitAt: undefined });
    return [dayList(p.leadId, now, 'That time has passed. Pick a day again.')];
  }
  return sendQuote(deps, input, p, {
    amountMinor: p.feeMinor ?? 0,
    includesMaterials: false,
    includesTransport: false,
    conditions: note,
    earliest: '',
    visitAt: p.visitAt,
  });
}

/** The typed text while an inspection offer is open: the fee, then the optional note. Null when not in these steps. */
async function handleInspectionStepText(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; text: string; wamid: string },
  p: QuotePending,
  again: (message: string) => Promise<BookingReply[]>,
): Promise<BookingReply[] | null> {
  const now = deps.nowMs?.() ?? Date.now();
  if (p.step === 'day' || p.step === 'time') {
    return [text('Pick from the list above, or type cancel to stop.')];
  }
  if (p.step === 'note') {
    const masked = maskContactDetails(input.text.trim());
    const note = masked.text.slice(0, NOTE_MAX);
    const replies = await sendInspectionOffer(deps, input, p, note);
    return masked.masked ? [text('We removed contact details from your note. Phone numbers and links are not shared before payment.'), ...replies] : replies;
  }
  // step 'fee' (or none): the fee, validated against the same limits as the web.
  const parsed = parseBookingInput('counter_amount', input.text);
  if (!parsed.ok || parsed.amountMinor == null) return again(BOOKING_PROMPT.counter_amount);
  const opts = await deps.quote!.options(input.userId, p.leadId);
  if (opts.status !== 'ok') return [text(`That request is no longer open. See it here: ${leadUrl(deps, p.leadId)}`)];
  if (parsed.amountMinor < opts.fee_min_minor || parsed.amountMinor > opts.fee_max_minor) {
    return again(feeRangeMessage(opts.fee_min_minor, opts.fee_max_minor));
  }
  await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...p, expiresAtMs: now + QUOTE_TTL_MS, step: 'day', feeMinor: parsed.amountMinor, tries: 0 });
  return [dayList(p.leadId, now, `Fee: ${money0(parsed.amountMinor)}. Which day can you visit?`)];
}

/** A tap on Quote, or on the Send quote / Inspection offer choice. Null when not a quote button. */
export async function handleQuoteButton(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; replyId: string },
): Promise<BookingReply[] | null> {
  if (!deps.quote) return null;
  const stepTap = await handleQuoteStepTap(deps, input);
  if (stepTap) return stepTap;
  const m = QUOTE_ID.exec(input.replyId.trim());
  if (!m) return null;
  const leadId = m[3]!;
  const opts = await deps.quote.options(input.userId, leadId);
  if (opts.status !== 'ok') {
    return [text(`That request is no longer open. See it here: ${leadUrl(deps, leadId)}`)];
  }
  const now = deps.nowMs?.() ?? Date.now();
  let type: 'fixed' | 'inspection' | null = null;
  if (m[2]) type = m[2].toLowerCase() as 'fixed' | 'inspection';
  else if (opts.allow_fixed && !opts.allow_inspection) type = 'fixed';
  else if (opts.allow_inspection && !opts.allow_fixed) type = 'inspection';
  if (!type) {
    return [
      {
        kind: 'buttons',
        body: 'How do you want to quote this job?',
        buttons: [
          { id: `lead:qtype:fixed:${leadId}`, title: 'Send quote' },
          { id: `lead:qtype:inspection:${leadId}`, title: 'Inspection offer' },
        ],
      },
    ];
  }
  if ((type === 'fixed' && !opts.allow_fixed) || (type === 'inspection' && !opts.allow_inspection)) {
    return [text('That quote type is not available for this service.')];
  }
  const pending: QuotePending = { leadId, type, expiresAtMs: now + QUOTE_TTL_MS, tries: 0, ...(type === 'inspection' ? { step: 'fee' as const } : {}) };
  await deps.setPending(input.identityId, QUOTE_PENDING_KIND, pending);
  return [text(quotePrompt(type, opts))];
}

/** The typed or transcribed quote. Null when no quote question is open. */
export async function handleQuoteText(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; text: string; wamid: string },
): Promise<BookingReply[] | null> {
  if (!deps.quote) return null;
  const row = await deps.getPending(input.identityId);
  if (!row || row.kind !== QUOTE_PENDING_KIND) return null;
  const now = deps.nowMs?.() ?? Date.now();
  const p = row.payload as unknown as QuotePending;
  if (!p.leadId || typeof p.expiresAtMs !== 'number' || p.expiresAtMs < now) {
    await deps.clearPending(input.identityId);
    return null;
  }
  // "cancel" leaves the quote step. Nothing is sent.
  if (input.text.trim().toLowerCase() === 'cancel') {
    await deps.clearPending(input.identityId);
    return [text('Quote cancelled. Tap Quote on the lead when you are ready.')];
  }
  const tries = (p.tries ?? 0) + 1;
  const again = async (message: string): Promise<BookingReply[]> => {
    if (tries >= QUOTE_MAX_TRIES) {
      await deps.clearPending(input.identityId);
      return [text(`We could not read that. You can send your quote in the app: ${leadUrl(deps, p.leadId)}`)];
    }
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, { ...p, tries });
    return [text(message)];
  };

  if (p.partial) {
    const t = input.text.toLowerCase();
    const both = /\bboth\b/.test(t);
    const neither = /\b(neither|none)\b/.test(t);
    const materials = both || /\bmaterials?\b/.test(t) || yesNo(input.text) === true;
    const transport = both || /\btransport\b/.test(t) || yesNo(input.text) === true;
    if (!both && !neither && !materials && !transport && yesNo(input.text) == null) {
      return again('Reply: both, materials, transport, or neither.');
    }
    return sendQuote(deps, input, p, {
      amountMinor: p.partial.amountMinor,
      includesMaterials: materials,
      includesTransport: transport,
      conditions: p.partial.conditions,
      earliest: p.partial.earliest,
    });
  }

  if (p.type === 'inspection') {
    return handleInspectionStepText(deps, input, p, again);
  }
  const parsed = parseBookingInput(p.type === 'fixed' ? 'price' : 'counter_amount', input.text);
  if (!parsed.ok || parsed.amountMinor == null) {
    return again(p.type === 'fixed' ? BOOKING_PROMPT.price : BOOKING_PROMPT.counter_amount);
  }
  const earliest = EARLIEST.exec(input.text)?.[1]?.toLowerCase() ?? '';
  if (p.type === 'fixed' && parsed.includesMaterials == null && parsed.includesTransport == null) {
    await deps.setPending(input.identityId, QUOTE_PENDING_KIND, {
      ...p,
      tries,
      partial: { amountMinor: parsed.amountMinor, conditions: parsed.conditions, earliest },
    });
    return [text('Does that price include materials and transport? Reply: both, materials, transport, or neither.')];
  }
  return sendQuote(deps, input, p, {
    amountMinor: parsed.amountMinor,
    includesMaterials: parsed.includesMaterials ?? false,
    includesTransport: parsed.includesTransport ?? false,
    conditions: parsed.conditions,
    earliest,
  });
}

async function sendQuote(
  deps: BookingInboundDeps,
  input: { userId: string; identityId: string; wamid: string },
  p: QuotePending,
  f: { amountMinor: number; includesMaterials: boolean; includesTransport: boolean; conditions: string; earliest: string; visitAt?: string },
): Promise<BookingReply[]> {
  const result = await deps.quote!.send({
    userId: input.userId,
    leadId: p.leadId,
    type: p.type,
    amountMinor: f.amountMinor,
    breakdown: {
      includesMaterials: f.includesMaterials,
      includesTransport: f.includesTransport,
      earliestAvailability: f.earliest,
      conditions: f.conditions,
      ...(f.visitAt ? { visitAt: f.visitAt } : {}),
    },
    // One message sends one quote, even if the webhook arrives twice.
    tokenHash: `quote:${p.leadId}:${input.wamid}`,
  });
  if (result.status === 'error' && result.code === 'fee_out_of_range') {
    // Keep the question open so they can answer again.
    return [text(feeRangeMessage(result.min_minor ?? 0, result.max_minor ?? 0))];
  }
  await deps.clearPending(input.identityId);
  if (result.status === 'ok' || result.status === 'duplicate') {
    const sent = text(`${p.type === 'inspection' ? 'Inspection offer' : 'Quote'} sent: ${money0(f.amountMinor)}. We will tell you when the buyer replies.`);
    // The inspection offer is complete (fee, visit time, note). Only a fixed quote can still take items in the app.
    if (p.type === 'inspection') return [sent];
    return [
      sent,
      {
        kind: 'cta_url',
        body: 'Add the items and a note to this quote in the app. Optional.',
        displayText: 'Add items and a note',
        url: leadUrl(deps, p.leadId),
      },
    ];
  }
  return [text(`That quote did not go through. You can send it in the app: ${leadUrl(deps, p.leadId)}`)];
}
