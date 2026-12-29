import type { AppBooking } from './types';

/**
 * The one rule for "Confirm job done" on every page. The server decides it (booking_can_confirm, migration 505): the vendor has marked
 * the job done, and it is not confirmed, paid out, refunded, cancelled or in dispute. A server without an answer means no.
 */
export function canConfirmJob(booking: Pick<AppBooking, 'canConfirm'> | null | undefined): boolean {
  return booking?.canConfirm === true;
}

/** Finished, with nothing left for the buyer to answer. */
export function jobIsPast(booking: Pick<AppBooking, 'canConfirm' | 'status'>): boolean {
  return booking.status === 'completed' && !canConfirmJob(booking);
}

/** The step to show. The server stores a started job as "paid" with a start time. */
export function jobStep(booking: Pick<AppBooking, 'status' | 'startedAt'>): string {
  return booking.status === 'paid' && booking.startedAt ? 'started' : booking.status;
}
