import { renderEmail, type BrandedEmail, type EmailSummaryRow } from './email.ts';
import { formatMoneyMinor } from './money.ts';
import { safeWebPath, webLinks } from './web-links.ts';

/**
 * Vendor event emails (everything except the profile review results, which are in vendor-status.ts).
 *
 * How a real notification row becomes an email:
 *
 *   notifications row (event_type, title, body, url, data)          the in-app notice, written by the database
 *     -> vendor_status_emails.kind = vendor_event_email_kind(event_type, title)      the queue (migration 105)
 *     -> vendor_event_email_facts(outbox_id)                         the facts the email needs (migration 108)
 *     -> renderVendorEventEmail({ kind, eventType, title, body, url, facts })        this file, through renderEmail
 *
 * The facts are looked up by the database from the request, lead, booking and so on. They hold only what a vendor may
 * see: never the buyer's budget (minimum, maximum or range), never contact details, never the text of a chat message.
 * When a row has no facts (an old row, or an event the database cannot describe), the email says what the app said
 * ("title" and "body") except for the kinds where that text could carry a budget or a message, which fall back to a
 * short fixed sentence.
 */

export const VENDOR_EVENT_KINDS = [
  'new_lead',
  'lead_reminder',
  'buyer_message',
  'quote_accepted',
  'quote_closed',
  'booking_confirmed',
  'visit_reminder',
  'payout',
  'plan_allowance',
  'account',
  'update',
] as const;
export type VendorEventKind = (typeof VENDOR_EVENT_KINDS)[number];

export function isVendorEventKind(value: string): value is VendorEventKind {
  return (VENDOR_EVENT_KINDS as readonly string[]).includes(value);
}

/** Map a notification's event type (and title, for reminders) to an email kind. Mirrors vendor_event_email_kind() in SQL. */
export function vendorEventKind(eventType: string, title = ''): VendorEventKind {
  const type = eventType.toLowerCase();
  if (type === 'vendor_lead' || type === 'lead_alert') {
    return /remind|still open|waiting/i.test(title) ? 'lead_reminder' : 'new_lead';
  }
  if (type === 'lead_reminder') return 'lead_reminder';
  if (type === 'chat_message' || type === 'buyer_message' || type === 'vendor_replied') return 'buyer_message';
  if (type === 'quote_accepted') return 'quote_accepted';
  if (type === 'quote_closed' || type === 'request_cancelled') return 'quote_closed';
  if (type === 'booking.paid' || type === 'booking_confirmed' || type.startsWith('booking_')) return 'booking_confirmed';
  if (type.startsWith('visit_') || type.startsWith('inspection_')) return 'visit_reminder';
  if (type.startsWith('payout.') || type === 'vendor.payout_sent') return 'payout';
  if (type.startsWith('wa_allowance') || type.startsWith('admin.') || type === 'purchase.confirmed') return 'plan_allowance';
  if (type.startsWith('vendor_bank_') || type.startsWith('avatar.')) return 'account';
  return 'update';
}

/* ------------------------------------------------------------------ facts */

/**
 * What the database tells the email about one event. Every field is optional. Dates are already written for people
 * ("Thu 17 Dec 2026, 10:30"), in Lagos time. `expiresAt` is ISO so the email can say how long is left when it is sent.
 */
export type VendorEventFacts = {
  eventType?: string;
  leadId?: string;
  conversationId?: string;
  bookingId?: string;
  requestTitle?: string;
  /** "Deep cleaning × 2, Window cleaning × 1". */
  service?: string;
  /** A place name or a slug; shown as a proper name. */
  area?: string;
  /** When the buyer needs the job, written. */
  needed?: string;
  expiresAt?: string;
  inspectionRequested?: boolean;
  /** Written preferred visit day and time. */
  inspectionWhen?: string;
  buyerFirstName?: string;
  quoteTotalMinor?: number;
  currency?: string;
  /** When a booking or visit happens, written. */
  when?: string;
  amountMinor?: number;
  payoutGrossMinor?: number;
  payoutFeeMinor?: number;
  /** Set when AskAlert changed the payout fee: what it would have been. */
  payoutFeeOriginalMinor?: number;
  /** What an admin wrote for the vendor about that change. */
  payoutFeeMessage?: string;
  planName?: string;
};

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const EVENT = /^[a-z0-9_.]{1,60}$/;

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, max) : undefined;
}
function idOf(value: unknown): string | undefined {
  return typeof value === 'string' && ID.test(value) ? value : undefined;
}
function minor(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** A fee can be nothing at all, unlike other amounts. */
function feeMinorOf(value: unknown): number | undefined {
  return value === 0 ? 0 : minor(value);
}

/** Reads the facts the database sent. Unknown keys are dropped, so a budget field can never reach an email. */
export function parseVendorFacts(raw: unknown): VendorEventFacts {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const expires = typeof r.expiresAt === 'string' && !Number.isNaN(Date.parse(r.expiresAt)) ? r.expiresAt : undefined;
  const facts: VendorEventFacts = {
    eventType: typeof r.eventType === 'string' && EVENT.test(r.eventType) ? r.eventType : undefined,
    leadId: idOf(r.leadId),
    conversationId: idOf(r.conversationId),
    bookingId: idOf(r.bookingId),
    requestTitle: text(r.requestTitle, 120),
    service: text(r.service, 160),
    area: text(r.area, 80),
    needed: text(r.needed, 60),
    expiresAt: expires,
    inspectionRequested: r.inspectionRequested === true ? true : undefined,
    inspectionWhen: text(r.inspectionWhen, 60),
    buyerFirstName: text(r.buyerFirstName, 40),
    quoteTotalMinor: minor(r.quoteTotalMinor),
    currency: typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency) ? r.currency : undefined,
    when: text(r.when, 60),
    amountMinor: minor(r.amountMinor),
    payoutGrossMinor: minor(r.payoutGrossMinor),
    payoutFeeMinor: feeMinorOf(r.payoutFeeMinor),
    payoutFeeOriginalMinor: feeMinorOf(r.payoutFeeOriginalMinor),
    payoutFeeMessage: text(r.payoutFeeMessage, 140),
    planName: text(r.planName, 60),
  };
  for (const key of Object.keys(facts) as Array<keyof VendorEventFacts>) {
    if (facts[key] === undefined) delete facts[key];
  }
  return facts;
}

/** "lekki-phase-1" or "Lekki Phase 1" as "Lekki Phase 1". */
export function properPlaceName(value: string): string {
  const spaced = value.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return spaced
    .split(' ')
    .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1).toLowerCase() : word))
    .join(' ');
}

/** "Lekki Phase 1, Lagos". */
function areaLine(area: string | undefined): string | undefined {
  if (!area) return undefined;
  const name = properPlaceName(area);
  return /lagos$/i.test(name) ? name : `${name}, Lagos`;
}

/** "Closes in 5 hours", "Closes in under an hour", or undefined once it has closed. */
export function timeLeftText(expiresAt: string | undefined, now: Date): string | undefined {
  if (!expiresAt) return undefined;
  const ms = Date.parse(expiresAt) - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return 'Closes in under an hour';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Closes in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.floor(hours / 24);
  return `Closes in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** "Inspection first requested, preferred Thu 17 Dec 2026, 10:30". The same line the WhatsApp alert and the lead card use. */
export function inspectionLine(when?: string): string {
  return when ? `Inspection first requested, preferred ${when}` : 'Inspection first requested';
}

/* ------------------------------------------------------------------ links */

/** The page each event opens. Every path here is a page the static export serves (a test checks each one). */
export function vendorEventTarget(kind: string, facts: VendorEventFacts, storedUrl = ''): string {
  const k: VendorEventKind = isVendorEventKind(kind) ? kind : 'update';
  switch (k) {
    case 'new_lead':
    case 'lead_reminder':
      return facts.leadId ? webLinks.vendor.lead(facts.leadId) : webLinks.vendor.leads();
    case 'buyer_message':
      if (facts.conversationId) return webLinks.vendor.chat(facts.conversationId);
      if (facts.leadId) return webLinks.vendor.lead(facts.leadId);
      return '/vendor/chat/';
    case 'quote_accepted':
    case 'quote_closed':
      return webLinks.vendor.quotes();
    case 'booking_confirmed':
    case 'visit_reminder':
      return facts.bookingId ? webLinks.vendor.booking(facts.bookingId) : webLinks.vendor.bookings();
    case 'payout':
      return webLinks.vendor.earnings();
    case 'plan_allowance':
      return webLinks.vendor.plan();
    case 'account': {
      const item = accountItem(facts.eventType);
      if (item === 'bank') return webLinks.vendor.payout();
      if (item === 'photo') return webLinks.vendor.profile();
      return webLinks.vendor.account();
    }
    default: {
      const safe = safeWebPath(storedUrl, webLinks.vendor.home());
      return safe.startsWith('/vendor/') ? safe : webLinks.vendor.home();
    }
  }
}

/* ------------------------------------------------------------------ event types */

function accountItem(eventType = ''): 'bank' | 'photo' | 'account' {
  if (eventType.startsWith('vendor_bank_')) return 'bank';
  if (eventType.startsWith('avatar.')) return 'photo';
  return 'account';
}

function accountResult(eventType = ''): 'approved' | 'rejected' | 'saved' | 'changed' {
  if (/(approved|verified|confirmed)$/.test(eventType)) return 'approved';
  if (/(rejected|failed|declined|mismatch)$/.test(eventType)) return 'rejected';
  if (/(saved|added|set)$/.test(eventType)) return 'saved';
  return 'changed';
}

function payoutState(eventType = ''): 'sent' | 'failed' | 'waiting' | 'pending' {
  if (eventType === 'payout.below_minimum') return 'waiting';
  if (/fail|reject|return/.test(eventType)) return 'failed';
  if (/sent|paid|complete/.test(eventType)) return 'sent';
  return 'pending';
}

function allowanceState(eventType = ''): 'low' | 'used_up' | 'purchase' | 'changed' {
  if (/exhaust|used_up|empty|zero/.test(eventType)) return 'used_up';
  if (/low|near|warn/.test(eventType)) return 'low';
  if (eventType === 'purchase.confirmed') return 'purchase';
  return 'changed';
}

function closedOutcome(eventType = ''): 'cancelled' | 'chosen_other' {
  return eventType === 'request_cancelled' ? 'cancelled' : 'chosen_other';
}

/* ------------------------------------------------------------------ copy */

type Built = {
  subject: string;
  label: string;
  heading: string;
  intro: string;
  rows: EmailSummaryRow[];
  button: string;
};

const NEXT = {
  new_lead: 'Send a quote while the lead is open. Replying first helps.',
  lead_reminder: 'Send your quote or pass on it.',
  buyer_message: 'Reply in AskAlert so the chat stays in one place.',
  quote_accepted: 'The booking continues once payment is confirmed.',
  quote_closed: 'No action needed. New leads keep coming.',
  booking_confirmed: 'The buyer’s details are on the booking page.',
  visit_reminder: 'Be on time and ask the buyer for the check-in code.',
} as const;

function row(label: string, value: string | undefined): EmailSummaryRow[] {
  return value ? [{ label, value }] : [];
}

function title80(facts: VendorEventFacts): string | undefined {
  return facts.requestTitle ? facts.requestTitle.slice(0, 80) : undefined;
}

function withTitle(subject: string, facts: VendorEventFacts): string {
  const t = title80(facts);
  return t ? `${subject}: ${t}` : subject;
}

function leadBuild(kind: 'new_lead' | 'lead_reminder', facts: VendorEventFacts, now: Date): Built {
  const area = areaLine(facts.area);
  const left = timeLeftText(facts.expiresAt, now);
  const hasFacts = Boolean(facts.service || area || facts.needed);
  const what = facts.service ?? 'a job';
  const place = area ? ` in ${area}` : '';
  const rows: EmailSummaryRow[] = [
    ...row('Service', facts.service),
    ...row('Area', area),
    ...row('Needed', facts.needed),
    ...row('Time left', left?.replace('Closes in ', '')),
  ];
  const inspection = facts.inspectionRequested ? `${inspectionLine(facts.inspectionWhen)}. ` : '';
  if (kind === 'new_lead') {
    return {
      subject: facts.service ? `New lead: ${facts.service}${place}` : 'New lead on AskAlert',
      label: 'New lead',
      heading: facts.service ? `New lead: ${facts.service}` : 'You have a new lead',
      intro: hasFacts
        ? `A buyer${place} wants ${what}. ${inspection}${NEXT.new_lead}`
        : `A buyer sent a request that matches your services. ${NEXT.new_lead}`,
      rows,
      button: 'Open the lead',
    };
  }
  return {
    subject: facts.service ? `Still open: ${facts.service}${place}` : 'A lead is still waiting for your quote',
    label: 'Lead reminder',
    heading: facts.service ? `Still open: ${facts.service}` : 'A lead is still waiting for your quote',
    intro: hasFacts
      ? `The buyer${place} is still choosing. ${left ? `${left}. ` : 'This lead has closed or is about to. '}${inspection}${NEXT.lead_reminder}`
      : `The buyer is still choosing. ${NEXT.lead_reminder}`,
    rows,
    button: 'Open the lead',
  };
}

function build(kind: VendorEventKind, input: VendorEventEmailInput, facts: VendorEventFacts, now: Date): Built {
  const title = title80(facts);
  const first = facts.buyerFirstName;
  const total =
    facts.quoteTotalMinor !== undefined ? formatMoneyMinor(facts.quoteTotalMinor, facts.currency ?? 'NGN') : undefined;
  switch (kind) {
    case 'new_lead':
    case 'lead_reminder':
      return leadBuild(kind, facts, now);

    case 'buyer_message':
      // The message itself is never in the email. Only who it is from and what it is about.
      return {
        subject: first ? `${first} sent you a message${title ? `: ${title}` : ''}` : withTitle('A buyer sent you a message', facts),
        label: 'New message',
        heading: first ? `${first} sent you a message` : 'A buyer sent you a message',
        intro: `${title ? `About ${title}. ` : ''}Open the chat to read it and reply. ${NEXT.buyer_message}`,
        rows: [...row('Request', title), ...row('From', first)],
        button: 'Read the message',
      };

    case 'quote_accepted':
      return {
        subject: withTitle('Your quote was accepted', facts),
        label: 'Quote accepted',
        heading: 'A buyer accepted your quote',
        intro: `${first ?? 'A buyer'} accepted your quote${title ? ` for ${title}` : ''}. ${NEXT.quote_accepted}`,
        rows: [...row('Request', title), ...row('Your quote', total)],
        button: 'See the next step',
      };

    case 'quote_closed': {
      const outcome = closedOutcome(facts.eventType);
      return {
        subject: withTitle('A request you quoted is closed', facts),
        label: 'Request closed',
        heading: outcome === 'cancelled' ? 'The buyer cancelled a request' : 'The buyer chose another quote',
        intro:
          (outcome === 'cancelled'
            ? `The buyer cancelled their request${title ? ` for ${title}` : ''}.`
            : `The buyer chose another vendor${title ? ` for ${title}` : ''}.`) + ` ${NEXT.quote_closed}`,
        rows: [...row('Request', title), ...row('Your quote', total)],
        button: 'Open your quotes',
      };
    }

    case 'booking_confirmed':
      return {
        subject: withTitle('Booking confirmed', facts),
        label: 'Booking confirmed',
        heading: 'Your booking is confirmed',
        intro: `${title ? `${title} is booked` : 'A buyer booked you'}${facts.when ? ` for ${facts.when}` : ''}. ${NEXT.booking_confirmed}`,
        rows: [...row('Request', title), ...row('When', facts.when), ...row('Area', areaLine(facts.area))],
        button: 'Open the booking',
      };

    case 'visit_reminder':
      return {
        subject: withTitle('Reminder: a visit is coming up', facts),
        label: 'Visit reminder',
        heading: facts.when ? `Visit coming up: ${facts.when}` : 'A visit is coming up',
        intro: `${title ? `Your visit for ${title}` : 'Your visit'}${facts.when ? ` is on ${facts.when}` : ' is coming up'}. ${NEXT.visit_reminder}`,
        rows: [...row('Request', title), ...row('When', facts.when), ...row('Area', areaLine(facts.area))],
        button: 'Open the booking',
      };

    case 'payout': {
      const state = payoutState(facts.eventType);
      const amount = facts.amountMinor !== undefined ? formatMoneyMinor(facts.amountMinor, facts.currency ?? 'NGN') : undefined;
      const heading =
        state === 'waiting' ? 'Your payout is carried over' : state === 'sent' ? 'Your payout is on its way' : state === 'failed' ? 'We could not send your payout' : 'Your payout is being processed';
      const intro =
        state === 'waiting'
          ? `Your balance is below the minimum payout. ${amount ?? 'It'} will be sent with your next payout.`
          : state === 'sent'
          ? `We sent ${amount ?? 'your payout'} to your saved bank account.`
          : state === 'failed'
            ? `We could not send ${amount ?? 'your payout'}. Check your payout details and we will try again.`
            : `We are processing ${amount ?? 'your payout'}. We tell you when it is sent.`;
      const original = facts.payoutFeeOriginalMinor;
      return {
        subject: heading,
        label: 'Payout',
        heading,
        intro:
          original !== undefined
            ? `${intro} Payout fee adjusted by AskAlert.${facts.payoutFeeMessage ? ` Message from AskAlert: ${facts.payoutFeeMessage}` : ''}`
            : facts.payoutFeeMinor !== undefined
              ? `${intro} The payout fee is the cost of sending money to your bank.`
              : intro,
        rows: [
          ...(facts.payoutFeeMinor !== undefined && facts.payoutGrossMinor !== undefined
            ? [
                ...row('Amount', formatMoneyMinor(facts.payoutGrossMinor, facts.currency ?? 'NGN')),
                ...(original !== undefined
                  ? [
                      ...row('Original payout fee', formatMoneyMinor(original, facts.currency ?? 'NGN')),
                      ...row('Payout fee charged', formatMoneyMinor(facts.payoutFeeMinor, facts.currency ?? 'NGN')),
                    ]
                  : row('Payout fee', formatMoneyMinor(facts.payoutFeeMinor, facts.currency ?? 'NGN'))),
                ...row('You receive', amount),
              ]
            : row('Amount', amount)),
          ...row('Status', state === 'sent' ? 'Sent' : state === 'failed' ? 'Needs attention' : state === 'waiting' ? 'Carried over' : 'Processing'),
        ],
        button: 'See your earnings',
      };
    }

    case 'plan_allowance': {
      const state = allowanceState(facts.eventType);
      const heading =
        state === 'used_up'
          ? 'Your WhatsApp allowance is used up'
          : state === 'low'
            ? 'Your WhatsApp allowance is running low'
            : state === 'purchase'
              ? 'Your purchase is confirmed'
              : 'Your plan was updated';
      const intro =
        state === 'used_up'
          ? 'You have used this period’s WhatsApp allowance. Buy more or change your plan to keep getting leads on WhatsApp.'
          : state === 'low'
            ? 'You are close to this period’s WhatsApp allowance. Buy more or change your plan before it runs out.'
            : state === 'purchase'
              ? 'We received your payment and your plan is up to date.'
              : 'There is a change on your plan.';
      return {
        subject: heading,
        label: 'Plan and allowance',
        heading,
        intro,
        rows: [...row('Plan', facts.planName), ...row('What happens next', 'You can change your plan any time.')],
        button: 'Open your plan',
      };
    }

    case 'account': {
      const item = accountItem(facts.eventType);
      const result = accountResult(facts.eventType);
      const noun = item === 'bank' ? 'payout details' : item === 'photo' ? 'profile photo' : 'account';
      const be = item === 'bank' ? 'were' : 'was';
      const verb = result === 'approved' ? 'approved' : result === 'rejected' ? 'not approved' : result === 'saved' ? 'saved' : 'changed';
      const heading = `Your ${noun} ${be} ${verb}`;
      return {
        subject: heading,
        label: 'Your account',
        heading,
        intro:
          result === 'rejected'
            ? `We could not approve your ${noun}. Open the page to fix it and send it again.`
            : result === 'changed'
              ? `Your ${noun} changed. If this was not you, contact support.`
              : `Your ${noun} ${be} ${verb}.`,
        rows: [...row('What happens next', result === 'rejected' ? 'Fix it and send it again.' : 'Nothing else to do.')],
        button: item === 'bank' ? 'Open payout details' : item === 'photo' ? 'Open your profile' : 'Open your account',
      };
    }

    default: {
      const heading = input.title;
      return {
        subject: 'An update on AskAlert',
        label: 'Update',
        heading,
        intro: input.body,
        rows: [{ label: 'What happens next', value: 'Open the app for the details.' }],
        button: 'Open AskAlert',
      };
    }
  }
}

const VFOOT = 'You are getting this because you have a vendor profile on AskAlert. You choose which updates reach you.';

export type VendorEventEmailInput = {
  kind: string;
  /** The in-app notice title and body. Used by the generic "update" email and never for the kinds that carry a budget or a message. */
  title: string;
  body: string;
  /** The notice's stored link. Used only for the generic "update" email; every other event has its own target. */
  path: string;
  /** What the database looked up for this event (vendor_event_email_facts). Unknown keys are dropped. */
  facts?: unknown;
  /** The notice's event_type, so the email can tell "payout sent" from "payout failed". Facts may carry it too. */
  eventType?: string;
  /** The unsubscribe page for this notice's group. Absent for a notice that cannot be switched off. */
  unsubscribeUrl?: string | null;
  logoUrl: string;
  siteUrl?: string;
  supportEmail?: string;
  /** Show the staged wording in the footer. Read from the database at send time; off unless true. */
  staged?: boolean;
  /** Clock for "time left"; tests set it. */
  now?: Date;
};

export function renderVendorEventEmail(input: VendorEventEmailInput): BrandedEmail {
  const kind: VendorEventKind = isVendorEventKind(input.kind) ? input.kind : 'update';
  const facts = parseVendorFacts(input.facts);
  if (input.eventType && !facts.eventType && EVENT.test(input.eventType)) facts.eventType = input.eventType;
  const built = build(kind, input, facts, input.now ?? new Date());
  const summary = built.rows.slice(0, 4);
  const subject = built.subject.length <= 78 ? built.subject : `${built.subject.slice(0, 77).trimEnd()}…`;
  return renderEmail({
    subject,
    label: built.label,
    heading: built.heading,
    intro: built.intro,
    summary,
    button: { label: built.button, path: vendorEventTarget(kind, facts, input.path) },
    footnote: VFOOT,
    manage: 'vendor',
    unsubscribeUrl: input.unsubscribeUrl ?? undefined,
    logoUrl: input.logoUrl,
    siteUrl: input.siteUrl,
    supportEmail: input.supportEmail,
    staged: input.staged,
  });
}
