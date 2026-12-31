import { countOf } from '@askalert/core';
import { timeLeft } from '../app/needs-you';
import { dedupeVendorBookings, vendorBookingTab } from '../app/list-filters';
import { visitTime } from '../readable';
import { vendorStep } from './next-step';
import type { VendorBooking, VendorLead } from './types';
import { deskFilterForLead } from './vendor-desk';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Leads that still wait for a first quote: the same ones as the Open tab. */
export const leadsToAnswer = (leads: readonly VendorLead[]): VendorLead[] => leads.filter((lead) => deskFilterForLead(lead) === 'open');

export const bookingHref = (booking: Pick<VendorBooking, 'leadId'>) => `/vendor/bookings/detail/?id=${encodeURIComponent(booking.leadId)}`;
export const leadHref = (id: string) => `/vendor/leads/?lead=${encodeURIComponent(id)}`;

/** Jobs still to do, the next visit first. One row for a job, and none that is over, in dispute or long gone quiet. */
export function upcomingJobs(bookings: readonly VendorBooking[], now: number): VendorBooking[] {
  const rank = (b: VendorBooking) => {
    const at = Date.parse(b.visitAt ?? '');
    return at > now - DAY ? at : Infinity;
  };
  return dedupeVendorBookings([...bookings])
    .filter((b) => ['needs_action', 'upcoming', 'in_progress'].includes(vendorBookingTab(b, now)))
    .sort((a, b) => (rank(a) === rank(b) ? Date.parse(b.when) - Date.parse(a.when) : rank(a) - rank(b)));
}

export type DoNext = { id: string; kind: 'visit' | 'job' | 'lead' | 'chat'; title: string; reason: string; href: string };

const VISIT_STEPS = ['vendor_arrive', 'vendor_confirm_visit', 'mark_viewing_done'];
const lagosDay = (ms: number) => Math.floor((ms + HOUR) / DAY);

/** Up to three things: a visit or a job to confirm, then a lead that ends within a day, then unread messages. */
export function doNext(leads: readonly VendorLead[], bookings: readonly VendorBooking[], unread: number, now: number): DoNext[] {
  const rows: DoNext[] = [];
  for (const b of upcomingJobs(bookings, now)) {
    const key = b.nextActionKey ?? '';
    const step = vendorStep(b);
    if (!step || !(VISIT_STEPS.includes(key) || key === 'mark_job_done')) continue;
    const at = Date.parse(b.visitAt ?? '');
    const days = lagosDay(at) - lagosDay(now);
    // A check-in is only something to do now once the visit is near.
    if (key === 'vendor_arrive' && !(days <= 1)) continue;
    const time = visitTime(b.visitAt)?.split(', ')[1];
    const when = key !== 'vendor_arrive' ? null : days === 0 ? `Visit today, ${time}` : days === 1 ? `Visit tomorrow, ${time}` : `Visit was ${visitTime(b.visitAt)}`;
    rows.push({ id: b.id, kind: key === 'mark_job_done' ? 'job' : 'visit', title: b.title, reason: when ? `${when} · ${step.label}` : step.label, href: bookingHref(b) });
  }
  const ending = leadsToAnswer(leads)
    .filter((lead) => Date.parse(lead.expiresAt ?? '') - now <= DAY)
    .sort((a, b) => Date.parse(a.expiresAt ?? '') - Date.parse(b.expiresAt ?? ''));
  for (const lead of ending) rows.push({ id: lead.id, kind: 'lead', title: lead.title, reason: `Lead ends in ${timeLeft(lead.expiresAt, now) ?? 'a moment'}`, href: leadHref(lead.id) });
  if (unread > 0) rows.push({ id: 'chat', kind: 'chat', title: countOf(unread, 'unread message'), reason: 'Open your chats', href: '/vendor/chat/' });
  return rows.slice(0, 3);
}

/**
 * The list of leads carries only a short form of each lead. What was already loaded for a lead (quotes, photos, the buyer's answers, the
 * reference) is kept when the list comes back, so an open lead does not lose parts every 45 seconds.
 */
export function mergeLead(before: VendorLead | undefined, next: VendorLead): VendorLead {
  if (!before) return next;
  const active = next.activeQuote;
  const loaded = before.publicRef !== undefined;
  return {
    ...next,
    title: loaded ? before.title : next.title,
    summary: loaded ? before.summary : next.summary,
    publicRef: next.publicRef ?? before.publicRef,
    brief: next.brief ?? before.brief,
    photos: next.photos?.length ? next.photos : before.photos,
    transcript: next.transcript ?? before.transcript,
    deadline: next.deadline ?? before.deadline,
    chatId: next.chatId ?? before.chatId,
    quotes: next.quotes ?? before.quotes?.map((quote) => (quote.id === active?.id ? { ...quote, status: active.status, amountMinor: active.amountMinor, validUntil: active.validUntil } : quote)),
  };
}
