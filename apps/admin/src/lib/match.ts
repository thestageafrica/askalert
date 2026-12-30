/** Matching a waiting request by hand: what the server sends, and the words staff read. */
import { z } from 'zod';

const counts = z.record(z.number());
export const matchQueueSchema = z.object({
  on: z.boolean(),
  rows: z.array(z.object({
    id: z.string(), ref: z.string().nullable(), category: z.string(), service: z.string().nullable(), area: z.string().nullable(), band: z.string(), hours: z.number(), vendors: z.number(),
    why: z.string(), asked: z.boolean(), late: z.boolean().nullable(), matched_at: z.string().nullable(),
  })),
});
export type MatchRow = z.infer<typeof matchQueueSchema>['rows'][number];

const candidate = z.object({ id: z.string(), name: z.string(), hard: z.array(z.string()), soft: z.array(z.string()) });
export type Candidate = z.infer<typeof candidate>;
export const candidatesSchema = z.object({
  on: z.boolean(), open: z.boolean(), max: z.number(), why: z.string().nullable(), asked_at: z.string().nullable(), note: z.string().nullable(), due_at: z.string().nullable(), matched_at: z.string().nullable(),
  vendors: z.array(candidate),
  reservations: z.array(z.object({ id: z.string(), prospect: z.string(), status: z.enum(['open', 'sent', 'expired', 'cancelled']), expires_at: z.string() })),
});
export const sentSchema = z.object({ ok: z.boolean(), sent: z.number(), not_sent: z.array(z.object({ id: z.string(), reason: z.string().nullable() })) });
export const matchStatsSchema = z.object({ opened: z.number(), asked: z.number(), matched: z.number(), hours_to_match: z.coerce.number().nullable(), got_price: z.number(), why: counts });

export const WHY_NAMES: Record<string, string> = {
  no_reply: 'Vendors were asked and none sent a price', no_vendor: 'No vendor in this category', no_area: 'No vendor covers the area', no_service: 'No vendor does this service', not_sent: 'Vendors exist, none was asked',
};
/** Nobody can set these aside. */
export const HARD_NAMES: Record<string, string> = {
  suspended: 'Suspended', not_approved: 'Not approved', blocked: 'The buyer or vendor blocked the other', documents_missing: 'A required document is missing', buyer_left: 'Not open to this vendor any more', already_sent: 'Already asked', buyer_chose_one: 'The buyer is asking one vendor only',
};
export const SOFT_NAMES: Record<string, string> = {
  other_category: 'Another category', service: 'Does not list this service', area: 'Outside their area', paused: 'Paused this service', not_open_today: 'Not open today', allowance: 'Reached today’s number of requests',
  declined_lately: 'Said no to a request in the last 7 days', quiet_hours: 'Quiet hours now: the alert waits', alerts_paused: 'Paused WhatsApp alerts',
};

const PROBLEMS: [string, string][] = [
  ['widen_needed', 'One of these vendors does not cover the area. Tick “Include vendors outside the area”.'],
  ['related_needed', 'One of these vendors does not list the service. Tick “Include a related service”.'],
  ['too_many_vendors', 'That is more vendors than one match may have.'],
  ['pick_vendor', 'Pick at least one vendor.'],
  ['switched_off', 'This is off. A super admin turns it on in Settings, Features.'],
  ['not_open', 'This request does not wait for a price any more.'],
  ['already_reserved', 'It is already kept for this prospect.'],
  ['prospect_unknown', 'There is no prospect with that reference.'],
];
/** null when the message is not one of ours. */
export function matchProblem(message: string): string | null {
  const stop = /not_allowed: ([a-z_]+)/.exec(message)?.[1];
  if (stop) return `Nothing was sent. One of these vendors cannot be used: ${HARD_NAMES[stop] ?? 'not allowed'}.`;
  return PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? null;
}

/** What a tick must allow before this vendor can be picked. */
export function mayPick(v: Candidate, widen: boolean, related: boolean): boolean {
  if (v.hard.length > 0) return false;
  if (v.soft.includes('area') && !widen) return false;
  return related || !(v.soft.includes('service') || v.soft.includes('other_category'));
}
