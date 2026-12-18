import { renderEmail, type BrandedEmail, type EmailSummaryRow } from './email.ts';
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
  /** Site path. Old shapes are repaired; anything not served falls back to the request page. */
  path?: string | null;
  requestId: string;
  logoUrl: string;
  siteUrl?: string;
  supportEmail?: string;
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
    subject: 'A vendor sent you an offer',
    label: 'New offer',
    heading: 'A vendor sent you an offer',
    intro: 'A vendor replied to your request with a price.',
    next: 'Open your request to read it. You can accept, ask a question or wait for more.',
    button: 'See the offer',
    footnote: FOOT,
  },
  negotiation_update: {
    subject: 'There is a new offer on your request',
    label: 'Offer update',
    heading: 'There is a new offer on your request',
    intro: 'A vendor changed their offer after your last message.',
    next: 'Open your request to see what changed.',
    button: 'See the offer',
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
    next: 'Open the app to read it.',
    button: 'Read the update',
    footnote: FOOT,
  },
  shortlist_reminder: {
    subject: 'Still deciding?',
    label: 'Reminder',
    heading: 'Your shortlist is waiting',
    intro: 'Pick a vendor, or reopen it later.',
    next: 'Quotes stay available for a limited time.',
    button: 'Open your shortlist',
    footnote: FOOT,
  },
  parked: {
    subject: 'We parked your request',
    label: 'Request parked',
    heading: 'We parked your request',
    intro: 'We parked this request after two reminders.',
    next: 'Tap Reopen when you are ready.',
    button: 'Reopen',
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

/** Naira total from kobo. Integers only. */
export function formatMoneyMinor(amountMinor: number, currency = 'NGN'): string {
  const major = Math.round(amountMinor) / 100;
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(major);
  } catch {
    return `${currency} ${Math.round(major)}`;
  }
}

export function renderBuyerNoticeEmail(input: BuyerNoticeInput): BrandedEmail {
  const copy = isBuyerNoticeMilestone(input.milestone) ? BUYER_COPY[input.milestone] : GENERIC_BUYER;
  const rows: EmailSummaryRow[] = [];
  const title = input.requestTitle?.trim();
  if (title) rows.push({ label: 'Request', value: title.slice(0, 120) });
  const vendor = input.vendorName?.trim();
  if (vendor && ['vendor_offer', 'updated_quote', 'negotiation_update', 'first_quote'].includes(input.milestone)) {
    rows.push({ label: 'From', value: vendor.slice(0, 80) });
  }
  if (typeof input.quoteTotalMinor === 'number' && Number.isInteger(input.quoteTotalMinor) && input.quoteTotalMinor > 0) {
    rows.push({ label: 'Quote total', value: formatMoneyMinor(input.quoteTotalMinor, input.currency ?? 'NGN') });
  } else if (typeof input.quoteCount === 'number' && input.quoteCount > 0) {
    rows.push({ label: 'Quotes', value: String(input.quoteCount) });
  }
  rows.push({ label: 'What happens next', value: copy.next });

  return renderEmail({
    subject: copy.subject,
    label: copy.label,
    heading: copy.heading,
    intro: copy.intro,
    summary: rows.slice(0, 4),
    button: { label: copy.button, path: safeWebPath(input.path, webLinks.request(input.requestId)) },
    footnote: copy.footnote,
    manage: 'buyer',
    logoUrl: input.logoUrl,
    siteUrl: input.siteUrl,
    supportEmail: input.supportEmail,
  });
}

/* ------------------------------------------------------------------ vendor */

/**
 * Vendor events that get an email. `source` says where the event comes from, so the audit can say which had no email.
 * Any vendor notice not listed here still gets a branded generic email from its own title and body (kind "update"),
 * so no vendor event is left without one.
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

type VendorCopy = { subject: string; label: string; button: string; next: string; footnote: string };

const VFOOT = 'You are getting this because you have a vendor profile on AskAlert. You choose which updates reach you.';

const VENDOR_COPY: Record<VendorEventKind, VendorCopy> = {
  new_lead: { subject: 'New lead on AskAlert', label: 'New lead', button: 'Open the lead', next: 'Send a quote while the lead is open. Replying first helps.', footnote: VFOOT },
  lead_reminder: { subject: 'A lead is still waiting for your quote', label: 'Lead reminder', button: 'Open the lead', next: 'The buyer is still choosing. Send your quote or pass.', footnote: VFOOT },
  buyer_message: { subject: 'A buyer sent you a message', label: 'New message', button: 'Read the message', next: 'Reply in AskAlert so the chat stays in one place.', footnote: VFOOT },
  quote_accepted: { subject: 'A buyer accepted your quote', label: 'Quote accepted', button: 'See the next step', next: 'The booking continues once payment is confirmed.', footnote: VFOOT },
  quote_closed: { subject: 'An update on a request you quoted', label: 'Request update', button: 'Open your quotes', next: 'No action needed. New leads keep coming.', footnote: VFOOT },
  booking_confirmed: { subject: 'Your booking is confirmed', label: 'Booking confirmed', button: 'Open the booking', next: 'The buyer’s details are on the booking page.', footnote: VFOOT },
  visit_reminder: { subject: 'Reminder: a visit is coming up', label: 'Visit reminder', button: 'Open the booking', next: 'Be on time and ask the buyer for the check-in code.', footnote: VFOOT },
  payout: { subject: 'An update on your payout', label: 'Payout', button: 'See your earnings', next: 'Payout details are on your earnings page.', footnote: VFOOT },
  plan_allowance: { subject: 'An update on your plan', label: 'Plan and allowance', button: 'Open your plan', next: 'You can change your plan any time.', footnote: VFOOT },
  account: { subject: 'An update on your account', label: 'Your account', button: 'Open your account', next: 'Check the details and fix anything that looks wrong.', footnote: VFOOT },
  update: { subject: 'An update on AskAlert', label: 'Update', button: 'Open AskAlert', next: 'Open the app for the details.', footnote: VFOOT },
};

export type VendorEventEmailInput = {
  kind: string;
  /** The in-app notice title and body. The email says the same thing. */
  title: string;
  body: string;
  /** Path inside the vendor area. Anything else goes to the vendor home. */
  path: string;
  logoUrl: string;
  siteUrl?: string;
  supportEmail?: string;
};

export function isVendorEventKind(value: string): value is VendorEventKind {
  return (VENDOR_EVENT_KINDS as readonly string[]).includes(value);
}

/** Only links inside the vendor area are allowed. */
function vendorPath(path: string): string {
  const safe = safeWebPath(path, webLinks.vendor.home());
  return safe.startsWith('/vendor/') ? safe : webLinks.vendor.home();
}

export function renderVendorEventEmail(input: VendorEventEmailInput): BrandedEmail {
  const copy = VENDOR_COPY[isVendorEventKind(input.kind) ? input.kind : 'update'];
  return renderEmail({
    subject: copy.subject,
    label: copy.label,
    heading: input.title,
    intro: input.body,
    summary: [{ label: 'What happens next', value: copy.next }],
    button: { label: copy.button, path: vendorPath(input.path) },
    footnote: copy.footnote,
    manage: 'vendor',
    logoUrl: input.logoUrl,
    siteUrl: input.siteUrl,
    supportEmail: input.supportEmail,
  });
}
