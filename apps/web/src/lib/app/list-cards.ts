import type { AppRequest } from './types';
import type { VendorBooking, VendorLead } from '../vendor/types';

/** What the list cards say about a request, a lead and a booking. */

export const REQUEST_STEPS = ['Searching', 'Asking', 'Quotes', 'Booked', 'Completed'] as const;
export const LEAD_STEPS = ['Asked', 'Quoted', 'Accepted', 'Booked', 'Done'] as const;
export const BOOKING_STEPS = ['Agree price', 'Work', 'Done'] as const;

export function requestStep(status: AppRequest['status']): number {
  return { searching: 0, asking: 1, quotes_ready: 2, booked: 3, completed: 4 }[status];
}

/** Null when the lead has ended and there is no progress to show. */
export function leadStep(status: VendorLead['status'], closed?: VendorLead['closed']): number | null {
  if (status === 'completed' || closed === 'completed') return 4;
  if (status === 'declined' || status === 'expired' || status === 'cancelled') return null;
  if (status === 'booked') return 3;
  if (status === 'accepted') return 2;
  return status === 'quoted' ? 1 : 0;
}

export function leadNote(lead: Pick<VendorLead, 'status' | 'activeQuote' | 'closed' | 'underReview'>): { text: string; actionNeeded: boolean } {
  if (lead.underReview) return { text: 'Under review. AskAlert is looking into the dispute.', actionNeeded: false };
  if (lead.status === 'completed') return { text: 'Job completed.', actionNeeded: false };
  if (lead.status === 'cancelled') return { text: 'The booking was cancelled.', actionNeeded: false };
  if (lead.closed === 'completed') return { text: 'Job completed.', actionNeeded: false };
  if (lead.status === 'declined') return { text: 'This lead was declined.', actionNeeded: false };
  if (lead.status === 'expired') return { text: 'This lead has closed. You can still chat if one was open.', actionNeeded: false };
  if (lead.status === 'accepted') return { text: 'The buyer chose you. Open the booking.', actionNeeded: true };
  if (lead.status === 'booked') return { text: 'Booked. Open the booking to follow the job.', actionNeeded: true };
  if (lead.status === 'questioned') return { text: 'You are talking with the buyer.', actionNeeded: true };
  if (lead.activeQuote?.status === 'countered') return { text: 'The buyer made an offer. Answer it.', actionNeeded: true };
  if (lead.status === 'quoted' || lead.activeQuote) return { text: 'Quote sent. Waiting for the buyer.', actionNeeded: false };
  return { text: 'Send your quote.', actionNeeded: true };
}

/** Null when the booking was closed without finishing. */
export function bookingStep(booking: Pick<VendorBooking, 'status' | 'currentStage'>): number | null {
  const stage = booking.currentStage ?? '';
  if (booking.status === 'cancelled' || stage === 'cancelled' || stage === 'expired') return null;
  if (booking.status === 'done' || stage === 'done') return 2;
  return stage === 'service' ? 1 : 0;
}

/** "lagos:lekki-phase-1" as "Lekki Phase 1". */
export function placeName(slug: string | null | undefined): string | null {
  if (!slug) return null;
  return slug
    .replace(/^[a-z]+:/, '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** "asked today", "asked 6 days ago", and a date once that says more. Counted in Lagos days. */
export function askedAgo(iso: string, now: Date = new Date()): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const day = (ms: number) => Math.floor((ms + 3_600_000) / 86_400_000);
  const days = day(now.getTime()) - day(at);
  if (days <= 0) return 'asked today';
  if (days === 1) return 'asked yesterday';
  return days <= 30 ? `asked ${days} days ago` : `asked on ${shortDate(iso)}`;
}

/** The one thing to do next on a request, as the card says it. */
export function requestAction(r: Pick<AppRequest, 'status' | 'ended' | 'underReview' | 'quotes'>, awaitingPayment: boolean): { text: string; yours: boolean } {
  if (r.underReview) return { text: 'AskAlert is looking into it', yours: false };
  if (r.ended) return { text: { refunded: 'Cancelled, with a full refund', cancelled: 'This request was cancelled', expired: 'It ran out of time' }[r.ended], yours: false };
  if (awaitingPayment) return { text: 'Pay to confirm your booking', yours: true };
  if (r.status === 'quotes_ready') return { text: r.quotes.length > 0 ? `Compare ${r.quotes.length} quote${r.quotes.length === 1 ? '' : 's'}` : 'See your quotes', yours: true };
  return { text: { searching: 'We are finding vendors', asking: 'Waiting for quotes', booked: 'Follow the job', completed: 'Job completed' }[r.status], yours: false };
}

/** A date or timestamp as "17 Dec". Null when there is none. */
export function shortDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' }).format(d);
}
