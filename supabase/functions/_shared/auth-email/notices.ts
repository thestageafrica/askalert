import { renderEmail, type BrandedEmail, type EmailSummaryRow } from './email.ts';
import { formatMoneyMinor } from './money.ts';
import { effectiveMilestone } from './quote-moment.ts';
import { safeWebPath, webLinks } from './web-links.ts';

/**
 * Buyer and vendor notice emails. One function per audience, all through renderEmail.
 *
 * Product rule (docs/WHATSAPP_GUIDE_SOURCE.md): a buyer sees vendor BUSINESS NAMES on quotes and offers.
 * What stays private until a booking is confirmed is CONTACT DETAILS (phone, email, address, account numbers).
 * So no email says names are private, and no email carries a vendor contact detail or the buyer's budget.
 */

export const BUYER_NOTICE_MILESTONES = [
  'request_received',
  'vendors_contacted',
  'first_quote',
  'quotes_ready',
  'shortlist_ready',
  'vendor_offer',
  'negotiation_update',
  'updated_quote',
  'nothing_yet',
  'deal_agreed',
  'booking_confirmed',
  'inspection_scheduled',
  'quote_ready_approve',
  'job_started',
  'job_completed',
  'payment_due',
  'review_request',
  'claim_update',
  'shortlist_reminder',
  'parked',
  'reopened',
] as const;
export type BuyerNoticeMilestone = (typeof BUYER_NOTICE_MILESTONES)[number];

export type BuyerNoticeInput = {
  milestone: string;
  /** The buyer's request title, e.g. "Two-bedroom shortlet, Lekki". */
  requestTitle?: string | null;
  /** The best or latest quote total in kobo (minor units), when there is one. */
  quoteTotalMinor?: number | null;
  currency?: string | null;
  /** A vendor business name, for offers and quotes. Never a contact detail. */
  vendorName?: string | null;
  /** Number of quotes in the shortlist, when known. */
  quoteCount?: number | null;
  /** True when the offer is a revised quote (a vendor_offer whose payload says updated). */
  updated?: boolean;
  /** Quote kind from the offer payload. 'inspection_offer' is a visit; every other kind is a job price. */
  offerKind?: string | null;
  /** When the shortlist's quotes stop being valid (the soonest valid_until), ISO. Used by the shortlist reminder. */
  quoteValidUntil?: string | null;
  /** Claim update: what changed. Both come from the claim event, never from free text. */
  claimKind?: string | null;
  claimStatus?: string | null;
  /** Clock for the "valid until" wording, and for tests. */
  now?: Date;
  /** Site path. Old shapes are repaired; anything not served falls back to the request page. */
  path?: string | null;
  requestId: string;
  /** The unsubscribe page for this notice's group. Absent for a notice that cannot be switched off. */
  unsubscribeUrl?: string | null;
  logoUrl: string;
  siteUrl?: string;
  supportEmail?: string;
  /** Show the staged wording in the footer. Read from the database at send time; off unless true. */
  staged?: boolean;
};

type BuyerCopy = {
  subject: string;
  label: string;
  heading: string;
  intro: string;
  next: string;
  button: string;
  footnote: string;
};

const FOOT = 'You are getting this because you asked AskAlert for help. You choose which updates reach you.';

const BUYER_COPY: Record<BuyerNoticeMilestone, BuyerCopy> = {
  request_received: {
    subject: 'We got your request',
    label: 'Request received',
    heading: 'We got your request',
    intro: 'AskAlert is matching verified vendors near you for this request.',
    next: 'We ask suitable vendors for quotes and tell you as soon as the first one arrives.',
    button: 'View your request',
    footnote: FOOT,
  },
  vendors_contacted: {
    subject: 'Vendors have your request',
    label: 'Vendors contacted',
    heading: 'We asked vendors for quotes',
    intro: 'Verified vendors near you have your request. You will see each vendor’s name with their quote. Contact details stay private until you book.',
    next: 'Quotes usually start arriving within a few hours.',
    button: 'View your request',
    footnote: FOOT,
  },
  first_quote: {
    subject: 'Your first quote is in',
    label: 'First quote',
    heading: 'Your first quote is in',
    intro: 'A vendor replied to your request. More quotes may still arrive.',
    next: 'Open your request to read the quote. You do not have to decide yet.',
    button: 'See the quote',
    footnote: FOOT,
  },
  quotes_ready: {
    subject: 'Your quotes are ready',
    label: 'Quotes ready',
    heading: 'Your quotes are ready',
    intro: 'Your shortlist is ready. Compare the quotes and pick one.',
    next: 'Pick a vendor to continue. Nothing is booked until you choose.',
    button: 'Compare quotes',
    footnote: FOOT,
  },
  shortlist_ready: {
    subject: 'Your shortlist is ready',
    label: 'Shortlist ready',
    heading: 'Your shortlist is ready',
    intro: 'We picked the best options for your request.',
    next: 'Open the app to compare them and choose one to book.',
    button: 'Compare options',
    footnote: FOOT,
  },
  vendor_offer: {
    subject: 'A vendor sent you a quote',
    label: 'New quote',
    heading: 'A vendor sent you a quote',
    intro: 'A vendor replied to your request with a price for the job.',
    next: 'Open your request to read it. You can accept it, ask a question or wait for more.',
    button: 'See the quote',
    footnote: FOOT,
  },
  negotiation_update: {
    subject: 'There is a new quote on your request',
    label: 'Quote update',
    heading: 'There is a new quote on your request',
    intro: 'A vendor changed their quote after your last message.',
    next: 'Open your request to see what changed.',
    button: 'See the quote',
    footnote: FOOT,
  },
  updated_quote: {
    subject: 'A vendor updated their quote',
    label: 'Updated quote',
    heading: 'A vendor updated their quote',
    intro: 'The total on one of your quotes changed.',
    next: 'Open your request to compare it with the others.',
    button: 'See the updated quote',
    footnote: FOOT,
  },
  nothing_yet: {
    subject: 'Still waiting on vendors',
    label: 'No quotes yet',
    heading: 'No quotes yet',
    intro: 'No vendor has replied so far.',
    next: 'You can widen the search, wait a little longer, or edit your request.',
    button: 'Open your request',
    footnote: FOOT,
  },
  deal_agreed: {
    subject: 'You accepted a quote',
    label: 'Quote accepted',
    heading: 'You accepted a quote',
    intro: 'Your choice is recorded. The next step is payment.',
    next: 'Pay on AskAlert to confirm your booking.',
    button: 'Continue',
    footnote: FOOT,
  },
  booking_confirmed: {
    subject: 'Your booking is confirmed',
    label: 'Booking confirmed',
    heading: 'Your booking is confirmed',
    intro: 'The vendor has your booking and knows when to expect you.',
    next: 'We will keep you updated before the day.',
    button: 'View booking',
    footnote: FOOT,
  },
  inspection_scheduled: {
    subject: 'Your visit is booked',
    label: 'Visit booked',
    heading: 'Your visit is booked',
    intro: 'A visit is booked. Have your check-in code ready when the vendor arrives.',
    next: 'The code is on your booking page. Share it only with the AskAlert vendor at the door.',
    button: 'View booking',
    footnote: FOOT,
  },
  quote_ready_approve: {
    subject: 'Your on-site quote is ready',
    label: 'Quote to approve',
    heading: 'Your on-site quote is ready',
    intro: 'The vendor sent a quote after the visit.',
    next: 'Review it and approve it in the app when you are ready.',
    button: 'Review the quote',
    footnote: FOOT,
  },
  job_started: {
    subject: 'Your job has started',
    label: 'Job started',
    heading: 'Your job has started',
    intro: 'The vendor marked your job as started.',
    next: 'We will tell you when it is done.',
    button: 'View booking',
    footnote: FOOT,
  },
  job_completed: {
    subject: 'Please confirm your job is done',
    label: 'Job done',
    heading: 'Is your job done?',
    intro: 'The vendor says the job is finished.',
    next: 'Confirm it, or report a problem. Then leave a quick review.',
    button: 'Confirm or report',
    footnote: FOOT,
  },
  payment_due: {
    subject: 'Payment due on your booking',
    label: 'Payment due',
    heading: 'Payment due on your booking',
    intro: 'Finish your payment on AskAlert to confirm your booking.',
    next: 'Your booking is confirmed once the payment goes through.',
    button: 'Pay on AskAlert',
    footnote: FOOT,
  },
  review_request: {
    subject: 'How did it go?',
    label: 'Your review',
    heading: 'How did it go?',
    intro: 'Tap to leave a rating. It helps the next buyer.',
    next: 'It takes less than a minute.',
    button: 'Leave a review',
    footnote: FOOT,
  },
  claim_update: {
    subject: 'An update on your claim',
    label: 'Claim update',
    heading: 'An update on your claim',
    intro: 'There is news on your claim.',
    next: 'Open your claim to read the full update.',
    button: 'Read the update',
    footnote: FOOT,
  },
  shortlist_reminder: {
    subject: 'Still deciding?',
    label: 'Reminder',
    heading: 'Your shortlist is waiting',
    intro: 'Pick a vendor, or reopen it later.',
    next: 'Open your shortlist to see how long each quote is valid.',
    button: 'Open your shortlist',
    footnote: FOOT,
  },
  parked: {
    subject: 'We paused your request',
    label: 'Request paused',
    heading: 'We paused your request',
    intro: 'We paused this request after two reminders.',
    next: 'Open your request and tap Reopen when you are ready.',
    button: 'Open your request',
    footnote: FOOT,
  },
  reopened: {
    subject: 'Your request is open again',
    label: 'Request reopened',
    heading: 'Your request is open again',
    intro: 'We are asking vendors again.',
    next: 'We tell you as soon as a quote arrives.',
    button: 'View your request',
    footnote: FOOT,
  },
};

const GENERIC_BUYER: BuyerCopy = {
  subject: 'An update on your request',
  label: 'Your request',
  heading: 'An update on your request',
  intro: 'There is news on your request.',
  next: 'Open the app to read it.',
  button: 'Open your request',
  footnote: FOOT,
};

export function isBuyerNoticeMilestone(value: string): value is BuyerNoticeMilestone {
  return (BUYER_NOTICE_MILESTONES as readonly string[]).includes(value);
}

export { formatMoneyMinor };

const OFFER_MILESTONES = ['vendor_offer', 'updated_quote', 'negotiation_update'];

/** A visit is an "inspection offer"; a job price is a "quote". Only the offer milestones change with the kind. */
const INSPECTION_COPY: Partial<Record<string, Partial<BuyerCopy>>> = {
  vendor_offer: {
    subject: 'A vendor sent you an inspection offer',
    label: 'Inspection offer',
    heading: 'A vendor sent you an inspection offer',
    intro: 'A vendor offered to visit before pricing the job. You pay the inspection fee, and it is credited to the job if you hire this vendor.',
    button: 'See the inspection offer',
  },
  updated_quote: {
    subject: 'A vendor updated their inspection offer',
    label: 'Updated inspection offer',
    heading: 'A vendor updated their inspection offer',
    intro: 'The inspection fee on one of your offers changed.',
    button: 'See the updated inspection offer',
  },
  negotiation_update: {
    subject: 'There is a new inspection offer on your request',
    label: 'Inspection offer update',
    heading: 'There is a new inspection offer on your request',
    intro: 'A vendor changed their inspection offer after your last message.',
    button: 'See the inspection offer',
  },
};

/** "Thu 24 Dec, 17:00" in Lagos time. */
export function lagosDateTime(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')}, ${get('hour')}:${get('minute')}`;
}

/** The shortlist reminder says how long the quotes really last, or sends the buyer to the page that does. */
export function shortlistValidityLine(validUntil: string | null | undefined, now: Date = new Date()): string {
  const at = validUntil ? new Date(validUntil) : null;
  if (!at || Number.isNaN(at.getTime())) return 'Open your shortlist to see how long each quote is valid.';
  if (at.getTime() <= now.getTime()) return 'Some of your quotes have run out. Open your shortlist to see which are still valid.';
  return `Your quotes are valid until ${lagosDateTime(validUntil as string)}.`;
}

const CLAIM_KIND_TEXT: Record<string, string> = {
  dispute: 'Your dispute',
  warranty_fault_returned: 'Your warranty claim',
  no_show: 'Your no-show report',
  quality: 'Your quality claim',
};
const CLAIM_STATUS_TEXT: Record<string, { label: string; sentence: string }> = {
  open: { label: 'Received', sentence: 'We received it and passed it to the vendor.' },
  under_review: { label: 'In review', sentence: 'We are reviewing it.' },
  resolved: { label: 'Resolved', sentence: 'It is resolved.' },
  closed: { label: 'Closed', sentence: 'It is closed.' },
};

/** What changed on a claim. Only known codes produce words; anything else says there is news and links to the claim. */
export function claimChange(kind?: string | null, status?: string | null): { intro: string; claim?: string; status?: string } {
  const claim = kind ? CLAIM_KIND_TEXT[kind] : undefined;
  const st = status ? CLAIM_STATUS_TEXT[status] : undefined;
  if (!claim && !st) return { intro: 'There is news on your claim.' };
  const subject = claim ?? 'Your claim';
  return { intro: `${subject} changed. ${st ? st.sentence : 'Open it to see what changed.'}`, claim: claim, status: st?.label };
}

/** "Your first quote is in: Two-bedroom shortlet, Lekki". Capped so a long title cannot make an unreadable subject. */
export function subjectWithTitle(subject: string, title?: string | null): string {
  const t = title?.replace(/\s+/g, ' ').trim();
  if (!t) return subject;
  const joined = subject.endsWith('?') ? `${subject} ${t}` : `${subject}: ${t}`;
  return joined.length <= 78 ? joined : `${joined.slice(0, 77).trimEnd()}…`;
}

export function renderBuyerNoticeEmail(input: BuyerNoticeInput): BrandedEmail {
  // A revised quote is queued as a vendor_offer whose payload says updated; the copy treats it as updated_quote.
  const milestone = effectiveMilestone(input.milestone, { updated: input.updated });
  const base = isBuyerNoticeMilestone(milestone) ? BUYER_COPY[milestone] : GENERIC_BUYER;
  const inspection = input.offerKind === 'inspection_offer' && OFFER_MILESTONES.includes(milestone);
  let copy: BuyerCopy = inspection ? { ...base, ...INSPECTION_COPY[milestone] } : base;
  const rows: EmailSummaryRow[] = [];
  const title = input.requestTitle?.trim();
  if (title) rows.push({ label: 'Request', value: title.slice(0, 120) });
  const vendor = input.vendorName?.trim();
  if (vendor && ['vendor_offer', 'updated_quote', 'negotiation_update', 'first_quote'].includes(milestone)) {
    rows.push({ label: 'From', value: vendor.slice(0, 80) });
  }

  let nextValue = copy.next;
  if (milestone === 'shortlist_reminder') {
    nextValue = shortlistValidityLine(input.quoteValidUntil, input.now);
  }
  if (milestone === 'claim_update') {
    const change = claimChange(input.claimKind, input.claimStatus);
    copy = { ...copy, intro: change.intro };
    if (change.claim) rows.push({ label: 'Claim', value: change.claim.replace(/^Your /, '') });
    if (change.status) rows.push({ label: 'Status', value: change.status });
  }

  if (typeof input.quoteTotalMinor === 'number' && Number.isInteger(input.quoteTotalMinor) && input.quoteTotalMinor > 0) {
    rows.push({ label: inspection ? 'Inspection fee' : 'Quote total', value: formatMoneyMinor(input.quoteTotalMinor, input.currency ?? 'NGN') });
  } else if (typeof input.quoteCount === 'number' && input.quoteCount > 0) {
    rows.push({ label: 'Quotes', value: String(input.quoteCount) });
  }
  rows.push({ label: 'What happens next', value: nextValue });

  return renderEmail({
    subject: subjectWithTitle(copy.subject, title),
    label: copy.label,
    heading: copy.heading,
    intro: copy.intro,
    summary: rows.slice(0, 4),
    button: { label: copy.button, path: safeWebPath(input.path, webLinks.request(input.requestId)) },
    footnote: copy.footnote,
    manage: 'buyer',
    unsubscribeUrl: input.unsubscribeUrl ?? undefined,
    logoUrl: input.logoUrl,
    siteUrl: input.siteUrl,
    supportEmail: input.supportEmail,
    staged: input.staged,
  });
}

export {
  VENDOR_EVENT_KINDS,
  isVendorEventKind,
  parseVendorFacts,
  renderVendorEventEmail,
  vendorEventKind,
  vendorEventTarget,
  type VendorEventEmailInput,
  type VendorEventFacts,
  type VendorEventKind,
} from './vendor-events.ts';
