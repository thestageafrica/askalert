/**
 * One email per moment.
 *
 * Six buyer milestones can email for the same thing happening (a vendor's quote arriving), because each is queued by a
 * different code path and the queue only stops a repeat of the SAME milestone:
 *
 *   first_quote         a request_events 'quote_received' (the first quote on the request)
 *   vendor_offer        buyer_fanout_vendor_offer, a later offer (migration 106)
 *   updated_quote       buyer_fanout_vendor_offer, a revised quote (migration 106)
 *   negotiation_update  a request_events 'negotiation_update' (a changed offer after the buyer's message)
 *   quotes_ready        the shortlist is ready (older name of shortlist_ready)
 *   shortlist_ready     request_events 'shortlist_ready'
 *
 * Within QUOTE_MOMENT_WINDOW_MINUTES, for one request, the buyer gets ONE email from this group: the highest priority
 * one. The decision runs when the email is about to go out (the drain), so it sees what was already sent and what else
 * is waiting. Push, WhatsApp and the in-app notice are not affected: each channel keeps its own rules.
 *
 * Pure functions, no imports, so the Edge Functions get the same file (pnpm emails:sync-edge).
 */

/** Highest priority first. A shortlist is the most useful email, a first quote the least (it is "more may follow"). */
export const QUOTE_MOMENT_MILESTONES = [
  'shortlist_ready',
  'quotes_ready',
  'updated_quote',
  'negotiation_update',
  'vendor_offer',
  'first_quote',
] as const;
export type QuoteMomentMilestone = (typeof QUOTE_MOMENT_MILESTONES)[number];

/** Same length as the per-vendor throttle for offers (migration 106). */
export const QUOTE_MOMENT_WINDOW_MINUTES = 10;

export function isQuoteMomentMilestone(value: string): value is QuoteMomentMilestone {
  return (QUOTE_MOMENT_MILESTONES as readonly string[]).includes(value);
}

/** Lower number = more important. Milestones outside the group return null (never suppressed by this rule). */
export function quoteMomentRank(milestone: string): number | null {
  const index = (QUOTE_MOMENT_MILESTONES as readonly string[]).indexOf(milestone);
  return index === -1 ? null : index;
}

/** One other email delivery for the same request, as the drain sees it. */
export type OtherEmailDelivery = {
  id: string;
  milestone: string;
  /** 'sent' or 'delivered' (already out), 'queued' (waiting), anything else is ignored. */
  status: string;
  /** When it was created (queued), ISO. */
  createdAt: string;
};

export type QuoteMomentDecision = { send: true } | { send: false; note: 'same_moment' };

/**
 * Decide whether this email may go. `others` are the request's other email deliveries in the same group.
 * - If any is already sent inside the window: skip (the buyer has their email for this moment).
 * - Else if any waiting one in the window outranks this one: skip (that one will go).
 * - Else send.
 * The queued uniqueness (one queued row per request, milestone, channel) means equal milestones never compete here.
 */
export function decideQuoteMomentEmail(
  self: { id: string; milestone: string; createdAt: string },
  others: ReadonlyArray<OtherEmailDelivery>,
  now: Date = new Date(),
): QuoteMomentDecision {
  const myRank = quoteMomentRank(self.milestone);
  if (myRank === null) return { send: true };
  const windowMs = QUOTE_MOMENT_WINDOW_MINUTES * 60_000;
  const inWindow = (iso: string) => {
    const at = Date.parse(iso);
    return Number.isFinite(at) && Math.abs(now.getTime() - at) <= windowMs;
  };
  for (const other of others) {
    if (other.id === self.id) continue;
    const otherRank = quoteMomentRank(other.milestone);
    if (otherRank === null || !inWindow(other.createdAt)) continue;
    if (other.status === 'sent' || other.status === 'delivered') return { send: false, note: 'same_moment' };
    if (other.status === 'queued' && otherRank < myRank) return { send: false, note: 'same_moment' };
  }
  return { send: true };
}

/**
 * The milestone name the copy and the rule use. A revised quote is queued as 'vendor_offer' with payload.updated = true
 * (migration 106), so it is read as 'updated_quote' here.
 */
export function effectiveMilestone(milestone: string, payload?: Record<string, unknown> | null): string {
  return milestone === 'vendor_offer' && payload?.updated === true ? 'updated_quote' : milestone;
}
