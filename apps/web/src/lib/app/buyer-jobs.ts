import { firstPaymentMade } from './awaiting-payment';
import { shortDate } from './list-cards';
import { visitTime } from '../readable';
import type { AppRequest } from './types';

/** What the buyer's booking lists say. Words and order only: no payment state is read back or changed here. */

export type JobTone = 'good' | 'info' | 'wait' | 'quiet';
export type JobPill = { label: string; tone: JobTone };

const STAGE_PILL: Record<string, JobPill> = {
  visit: { label: 'Visit booked', tone: 'info' },
  job_price: { label: 'Price to agree', tone: 'wait' },
  pay_balance: { label: 'Pay the balance', tone: 'wait' },
  service: { label: 'In progress', tone: 'info' },
  disputed: { label: 'Under review', tone: 'wait' },
  done: { label: 'Done', tone: 'good' },
};

/** A booking's state in plain words. The stored status still reads "awaiting payment" after a paid visit, so the stage is asked first. */
export function bookingPill(request: Pick<AppRequest, 'booking' | 'inspectionBooking' | 'underReview' | 'ended'>): JobPill {
  const booking = request.booking;
  if (request.underReview || booking?.status === 'disputed') return { label: 'Under review', tone: 'wait' };
  if (booking?.status === 'cancelled' || request.ended) return { label: 'Cancelled', tone: 'quiet' };
  if (booking?.status === 'completed') return { label: 'Done', tone: 'good' };
  const known = STAGE_PILL[booking?.stage ?? ''];
  if (known) return known;
  if (!firstPaymentMade(request)) return { label: 'Pay to confirm', tone: 'wait' };
  return booking?.status === 'awaiting_payment' ? { label: 'Visit booked', tone: 'info' } : { label: booking?.startedAt ? 'In progress' : 'Booked', tone: 'info' };
}

/** The price of the job, once there is one. */
export const jobPrice = (request: Pick<AppRequest, 'booking'>): number | null => (request.booking && request.booking.totalMinor > 0 ? request.booking.totalMinor : null);

const visitOf = (r: AppRequest) => r.booking?.visitAt ?? r.booking?.scheduledAt ?? null;
const visitMs = (r: AppRequest) => {
  const at = visitOf(r);
  return at ? Date.parse(at) : Number.MAX_SAFE_INTEGER;
};

/** Bookings that are not over: the soonest date first, those without a date after them, newest first. */
export function upcomingBookings(requests: readonly AppRequest[]): AppRequest[] {
  return requests
    .filter((r) => r.booking && !['completed', 'cancelled'].includes(r.booking.status) && r.booking.stage !== 'done' && !r.ended)
    .sort((a, b) => visitMs(a) - visitMs(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** "Fri 1 Jan, 16:00", or that there is no date yet. */
export const bookingWhen = (r: AppRequest): string => visitTime(visitOf(r)) ?? r.booking?.slotLabel ?? 'No date yet';

/** The buyer's requests with one vendor: booked with them, or with a quote from them and nobody booked yet. Newest first. */
export function jobsWith(requests: readonly AppRequest[], vendorId: string): AppRequest[] {
  return requests
    .filter((r) => (r.booking ? r.booking.vendorId === vendorId : !r.ended && r.quotes.some((q) => q.vendorId === vendorId)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The pill on a row of the Past jobs sheet. */
export function pastJobPill(r: AppRequest): JobPill {
  if (!r.booking) return { label: 'Quote sent', tone: 'quiet' };
  const pill = bookingPill(r);
  return ['Pay to confirm', 'Visit booked', 'Booked'].includes(pill.label) ? { label: 'Upcoming', tone: 'wait' } : pill;
}

/** When the job was, is, or was asked for. */
export function jobDate(r: AppRequest, now = Date.now()): string {
  if (r.booking?.completedAt) return longDate(r.booking.completedAt);
  const visit = visitOf(r);
  if (visit && Date.parse(visit) > now) return `Visit ${visitTime(visit)}`;
  return longDate(visit ?? r.createdAt);
}

const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

export type UsedVendor = { vendorId: string; name: string; requestId: string; jobs: number; latest: number; when: string };

/** The people this buyer has paid, also those paid for a visit only. The latest job first, each vendor once. */
export function usedVendors(requests: readonly AppRequest[], now = Date.now()): UsedVendor[] {
  const found = new Map<string, UsedVendor>();
  for (const r of requests) {
    const { booking } = r;
    if (!booking?.vendorId || !firstPaymentMade(r)) continue;
    const at = Date.parse(booking.completedAt ?? visitOf(r) ?? r.createdAt);
    const before = found.get(booking.vendorId);
    if (before && before.latest >= at) continue;
    found.set(booking.vendorId, {
      vendorId: booking.vendorId, name: booking.vendorName, requestId: r.id, jobs: jobsWith(requests, booking.vendorId).length, latest: at,
      when: at > now ? `next ${shortDate(new Date(at).toISOString())}` : `last ${shortDate(new Date(at).toISOString())}`,
    });
  }
  return [...found.values()].sort((a, b) => b.latest - a.latest);
}
