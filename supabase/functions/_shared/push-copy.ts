/**
 * The words of every buyer push. Fixed per milestone: a push never carries a vendor or business name, a request title, an
 * amount, a fee, a balance or a budget, whatever the in-app notice holds. The details stay in the app behind the tap.
 *
 * send-push builds the push from this table and the milestone only; it never forwards the notice's own title or body.
 * No template here has a placeholder except two: the vendor offer and the job started push show the vendor's public business
 * name, and only that (see businessNameForPush). An unknown milestone gets the generic line.
 */
export type PushText = { title: string; body: string };

/** The one placeholder any push text may hold, and only the vendor offer: the vendor's public business name. */
export const BUSINESS_NAME_PLACEHOLDER = '{businessName}';
export const BUSINESS_NAME_MAX = 40;
export const NAMELESS_VENDOR = 'A vendor';

/** The job started push without a usable business name. */
export const JOB_STARTED_NAMELESS_BODY = 'Your vendor has started your job.';

/**
 * The business name as it may appear in a push: the public business name only, cut to 40 characters. Anything that looks like a
 * phone number, an address or a link is not shown, and neither is an empty name: the push then says "A vendor".
 */
export function businessNameForPush(raw: unknown): string {
  return usableBusinessName(raw) ?? NAMELESS_VENDOR;
}

/** The same rules, but null when there is no name that may be shown. */
export function usableBusinessName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name || /\d{5,}|@|https?:|www\./i.test(name) || /[{}]/.test(name)) return null;
  return name.length > BUSINESS_NAME_MAX ? `${name.slice(0, BUSINESS_NAME_MAX - 1).trimEnd()}…` : name;
}

export const GENERIC_PUSH: PushText = { title: 'AskAlert', body: 'You have an update. Open AskAlert to see it.' };

export const PUSH_COPY: Readonly<Record<string, PushText>> = {
  first_quote: { title: 'New quote', body: 'You have a new quote. Open AskAlert to review it.' },
  quotes_ready: { title: 'Quotes ready', body: 'Your quotes are ready. Open AskAlert to compare them.' },
  vendor_offer: { title: 'New offer', body: `${BUSINESS_NAME_PLACEHOLDER} sent you an offer. Open AskAlert to see it.` },
  vendors_contacted: { title: 'Vendors contacted', body: 'We asked vendors for quotes. Open AskAlert to follow along.' },
  negotiation_update: { title: 'Negotiation update', body: 'There is news on your negotiation. Open AskAlert to see it.' },
  shortlist_ready: { title: 'Shortlist ready', body: 'Your shortlist is ready. Open AskAlert to choose.' },
  payment_due: { title: 'Payment due', body: 'A payment is due. Open AskAlert to pay.' },
  deal_agreed: { title: 'Deal agreed', body: 'A deal is agreed. Open AskAlert for the next step.' },
  booking_confirmed: { title: 'Booking confirmed', body: 'Your booking is confirmed. Open AskAlert for the details.' },
  job_completed: { title: 'Job completed', body: 'Your job is marked complete. Open AskAlert to confirm.' },
  review_request: { title: 'How did it go?', body: 'Tell us how it went. Open AskAlert to leave a review.' },
  inspection_scheduled: { title: 'Inspection scheduled', body: 'A visit is booked. Open AskAlert for the time and your check-in code.' },
  check_in_code: { title: 'Your check-in code', body: 'Your check-in code is ready. Open AskAlert to see it.' },
  quote_ready_approve: { title: 'Quote ready to approve', body: 'An on-site quote is ready. Open AskAlert to review and approve it.' },
  job_started: { title: 'Job started', body: `${BUSINESS_NAME_PLACEHOLDER} has started your job.` },
  claim_update: { title: 'Claim update', body: 'There is an update on your claim. Open AskAlert to read it.' },
};

export function pushTextFor(milestone: string | null | undefined, businessName?: unknown): PushText {
  const text = (milestone && PUSH_COPY[milestone]) || GENERIC_PUSH;
  if (!text.body.includes(BUSINESS_NAME_PLACEHOLDER)) return text;
  if (milestone === 'job_started') {
    const name = usableBusinessName(businessName);
    return { title: text.title, body: name ? text.body.replace(BUSINESS_NAME_PLACEHOLDER, name) : JOB_STARTED_NAMELESS_BODY };
  }
  return { title: text.title, body: text.body.replace(BUSINESS_NAME_PLACEHOLDER, businessNameForPush(businessName)) };
}
