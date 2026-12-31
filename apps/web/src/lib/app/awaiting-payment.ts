import type { AppRequest } from './types';

/** An inspection that has not had its fee paid yet. Later states (paid, visit done) are past the first payment. */
const UNPAID_INSPECTION_STATES = new Set(['INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED']);

/** Stages a booking only reaches once its first payment is in. The stored status still says "awaiting payment" there, for the job itself. */
const PAID_STAGES = new Set(['visit', 'job_price', 'pay_balance', 'service', 'disputed', 'done']);

/** Has this buyer paid this vendor anything: the visit fee, or the job? */
export function firstPaymentMade(request: Pick<AppRequest, 'booking' | 'inspectionBooking'>): boolean {
  const booking = request.booking;
  if (!booking || booking.status === 'cancelled') return false;
  return booking.status !== 'awaiting_payment' || PAID_STAGES.has(booking.stage ?? '') || Boolean(request.inspectionBooking?.feePaidAt);
}

/**
 * A chosen vendor is not a confirmed booking until the first payment is verified. Until then the badge reads
 * "Awaiting payment", not "Booked".
 */
export function awaitingPayment(request: Pick<AppRequest, 'status' | 'booking' | 'inspectionBooking'>): boolean {
  if (request.status !== 'booked') return false;
  const inspection = request.inspectionBooking;
  if (inspection) {
    return !inspection.feePaidAt && UNPAID_INSPECTION_STATES.has(inspection.state);
  }
  return request.booking?.status === 'awaiting_payment' && !firstPaymentMade(request);
}

/** The quote the buyer chose: the inspection booking's quote, else the one at the booking's price, else the only one. */
export function chosenQuoteId(
  request: Pick<AppRequest, 'booking' | 'inspectionBooking' | 'quotes'>,
): string | null {
  const byInspection = request.inspectionBooking?.quoteId;
  if (byInspection && request.quotes.some((q) => q.id === byInspection)) return byInspection;
  const total = request.booking?.totalMinor;
  const byPrice = total != null ? request.quotes.find((q) => q.priceMinor === total) : undefined;
  if (byPrice) return byPrice.id;
  return request.quotes.length === 1 ? (request.quotes[0]?.id ?? null) : null;
}
