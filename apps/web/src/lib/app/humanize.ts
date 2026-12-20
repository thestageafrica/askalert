/**
 * Words for stored values. Database values (SEARCHING, awaiting_payment, inspection_offer) are never shown
 * to people. Known values get a plain phrase; anything else is turned into sentence case, so a new value
 * still reads as words and never as a code.
 */
const WORDS: Record<string, string> = {
  DRAFT: 'Draft', CLARIFYING: 'Clarifying', SEARCHING: 'Finding vendors', OUTREACH: 'Contacting vendors',
  NEGOTIATING: 'Negotiating', RANKING: 'Comparing offers', AWAITING_USER: 'Waiting for you', BOOKED: 'Booked',
  PAID: 'Paid', COMPLETED: 'Completed', REVIEWED: 'Reviewed', EXPIRED: 'Expired', CANCELLED: 'Cancelled', DISPUTED: 'In review',
  awaiting_payment: 'Waiting for payment', in_progress: 'In progress', pending: 'Pending', accepted: 'Accepted',
  declined: 'Declined', withdrawn: 'Withdrawn', superseded: 'Replaced by a newer quote', sent: 'Sent', open: 'Open',
  inspection_offer: 'Inspection', rate_card: 'Rate card', instant: 'Instant', custom: 'Custom',
};

export function humanize(value: string | null | undefined): string {
  if (!value) return '';
  const known = WORDS[value];
  if (known) return known;
  const s = value.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
