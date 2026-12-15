import type { AppRequest } from './types';
import type { VendorBooking, VendorLead } from '../vendor/types';

/** What the list cards say about a request, a lead and a booking. */

export const REQUEST_STEPS = ['Searching', 'Asking', 'Quotes', 'Booked', 'Completed'] as const;
export const LEAD_STEPS = ['New', 'Quoted', 'Accepted', 'Booked', 'Completed'] as const;
export const BOOKING_STEPS = ['Agree price', 'Work', 'Done'] as const;

export function requestStep(status: AppRequest['status']): number {
  return { searching: 0, asking: 1, quotes_ready: 2, booked: 3, completed: 4 }[status];
}

export function requestNote(request: Pick<AppRequest, 'status' | 'quotes'>): string {
  const n = request.quotes.length;
  switch (request.status) {
    case 'searching':
      return 'We are finding vendors for you.';
    case 'asking':
      return 'Vendors are being asked. Quotes appear here.';
    case 'quotes_ready':
      return n > 0 ? `${n} quote${n === 1 ? '' : 's'} ready. Compare and choose.` : 'Quotes are ready. Compare and choose.';
    case 'booked':
      return 'Booked. Open to follow the job.';
    case 'completed':
      return 'Job completed.';
  }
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
  if (lead.closed === 'completed') return { text: 'Job completed. Moved here after 30 days.', actionNeeded: false };
  if (lead.status === 'declined') return { text: 'This lead was declined.', actionNeeded: false };
  if (lead.status === 'expired') return { text: 'This lead has expired.', actionNeeded: false };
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

/** A date or timestamp as "17 Dec". Null when there is none. */
export function shortDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' }).format(d);
}
