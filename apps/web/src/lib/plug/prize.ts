/** The Prize Draw as the server reports it, and the words for it. */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import { naira } from './summary';
import type { SignUpSide } from './referral-code';

const n = z.number().int();
const prizeType = z.enum(['PHYSICAL', 'CASH', 'VOUCHER']);
const winnerStatus = z.enum(['NOTIFIED', 'VERIFIED', 'FULFILLED', 'UNCLAIMED', 'FORFEITED']);
export const prizeCardSchema = z.object({
  id: z.string(), title: z.string(), description: z.string(), prize_type: prizeType, value_kobo: n, closes_at: z.string(), ends_at: z.string(), status: z.string(), open: z.boolean(),
  image: z.object({ path: z.string(), alt: z.string() }).nullable(), terms_version: n, agreed: z.boolean(), tickets: z.array(z.object({ n, new: z.boolean() })), total: n, cap: n, ready: z.boolean(), more: n.nullable(),
  can_enter: z.boolean(), under_review: z.boolean().optional(), free_entry: z.boolean(), winning_ticket: n.nullable(),
  winner: z.object({ id: z.string(), ticket: n, status: winnerStatus, claim_by: z.string(), step: z.string().nullable() }).nullable(),
});
export type PrizeCard = z.infer<typeof prizeCardSchema>;
const publicSchema = z.array(z.object({
  id: z.string(), title: z.string(), prize_type: prizeType, value_kobo: n, starts_at: z.string(), ends_at: z.string(), closes_at: z.string(), status: z.string(), cancel_reason: z.string().nullable(), seed_commitment: z.string().nullable(),
  entries_count: n.nullable(), entries_hash: z.string().nullable(), drand_round: n.nullable(), terms_version: n, terms: z.string().nullable(), terms_draft: z.boolean(), tickets: z.array(n).nullable(),
  draw: z.object({ run_at: z.string(), seed: z.string(), drand_value: z.string().nullable(), reduced: z.boolean(), winning_index: n.nullable(), winning_ticket: n.nullable() }).nullable(),
  winners: z.array(z.object({ ticket: n, status: winnerStatus, name: z.string().nullable() })).nullable(),
}));
export type PublicDraw = z.infer<typeof publicSchema>[number];

async function call(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: string | null }> {
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return { data: null, error: 'offline' };
  const { data, error } = await client.rpc(name, args).then((r) => r, () => ({ data: null, error: { message: 'offline' } }));
  return { data, error: error ? error.message : null };
}
export async function loadPrize(mode: SignUpSide): Promise<PrizeCard | null> {
  const parsed = prizeCardSchema.safeParse((await call('my_prize', { p_mode: mode })).data);
  return parsed.success ? parsed.data : null;
}
const pageSchema = z.discriminatedUnion('on', [
  z.object({ on: z.literal(false) }),
  z.object({
    on: z.literal(true), now: z.string(), prize: prizeCardSchema.extend({ per: n, min_job_kobo: n, drand_value: z.string().nullable() }).nullable(),
    upcoming: z.object({ title: z.string(), value_kobo: n, starts_at: z.string(), ends_at: z.string() }).nullable(),
    past: z.array(z.object({ id: z.string(), title: z.string(), drawn_at: z.string(), ticket: n.nullable(), name: z.string().nullable() })),
  }),
]);
export type PrizePage = Extract<z.infer<typeof pageSchema>, { on: true }>;
export type FullPrize = NonNullable<PrizePage['prize']>;
/** Null when it could not be read. */
export async function loadPrizePage(mode: SignUpSide): Promise<z.infer<typeof pageSchema> | null> {
  const parsed = pageSchema.safeParse((await call('my_prize_page', { p_mode: mode })).data);
  return parsed.success ? parsed.data : null;
}

export type Phase = 'Upcoming' | 'Open' | 'Closed' | 'Drawn';
export const phaseOf = (prize: Pick<PrizeCard, 'open' | 'winning_ticket' | 'status'>): Phase =>
  prize.winning_ticket !== null || prize.status === 'DRAWN' || prize.status === 'FULFILLED' ? 'Drawn' : prize.open ? 'Open' : 'Closed';
/** What the clock counts down to: the opening, then the moment tickets lock, then the draw time. Null when only the draw itself is still to come. */
export function milestone(page: PrizePage, now: number): { say: string; at: string } | null {
  const { prize, upcoming } = page;
  if (!prize) return upcoming ? { say: 'Opens in', at: upcoming.starts_at } : null;
  if (phaseOf(prize) === 'Drawn') return null;
  if (prize.open) return { say: 'Tickets lock in', at: prize.closes_at };
  return Date.parse(prize.ends_at) > now ? { say: 'Draw time in', at: prize.ends_at } : null;
}
export function timeLeft(at: string, now: number) {
  const s = Math.max(0, Math.floor((Date.parse(at) - now) / 1000));
  return { days: Math.floor(s / 86_400), hours: Math.floor((s % 86_400) / 3600), min: Math.floor((s % 3600) / 60), sec: s % 60 };
}
/** The clock in words, for a screen reader. Whole minutes, so it is not read out every second. */
export function spokenTime(left: Pick<ReturnType<typeof timeLeft>, 'days' | 'hours' | 'min'>): string {
  const parts = [[left.days, 'day'], [left.hours, 'hour'], [left.min, 'minute']] as const;
  return parts.filter(([value], i) => value > 0 || i === 2).map(([value, word]) => `${value} ${word}${value === 1 ? '' : 's'}`).join(', ');
}
export const prizeHome = (mode: SignUpSide): string => (mode === 'vendor' ? '/vendor/prize-draw/' : '/app/prize-draw/');

/** Null when it could not be read; an empty list when nothing is open to see. */
export async function loadDraws(id: string | null): Promise<PublicDraw[] | null> {
  if (id !== null && !z.string().uuid().safeParse(id).success) return [];
  const { data, error } = await call('prize_public', { p_campaign: id });
  const parsed = publicSchema.safeParse(data);
  return error || !parsed.success ? null : parsed.data;
}

const PROBLEMS: readonly [string, string][] = [
  ['adult_required', 'You must be 18 or older and have read the terms.'], ['terms_changed', 'The terms have changed. Reload the page and read them again.'], ['entry_closed', 'Entries are closed.'],
  ['not_eligible', 'You cannot take part in this draw. You need a checked WhatsApp number, and AskAlert staff cannot take part.'], ['already_entered', 'You already used your free entry.'], ['entry_cap', 'You already have the most tickets one person can have.'],
  ['fields_invalid', 'Check each box. A phone number has 10 to 15 digits and an account number has 10.'], ['prize_locked', 'The time to confirm is over, or you already did.'],
  ['key_missing', 'We cannot take your details safely right now. Your prize is safe. Please try again later today.'],
];
const said = (error: string | null) => (error === null ? null : (PROBLEMS.find(([code]) => error.includes(code))?.[1] ?? 'That did not work. Please try again.'));
/** Each returns what went wrong, or null. */
export const claimTickets = async (prize: PrizeCard) => said((await call('my_prize_claim', { p_campaign: prize.id, p_adult: true, p_terms_version: prize.terms_version })).error);
export const enterFree = async (prize: PrizeCard) => said((await call('my_prize_free_entry', { p_campaign: prize.id, p_adult: true, p_terms_version: prize.terms_version })).error);
/** The details go to our server, which locks them before they reach the database. */
export async function confirmPrize(winner: string, showName: boolean, details: Record<string, string>): Promise<string | null> {
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return said('offline');
  const { data, error } = await client.functions.invoke('prize-details', { body: { action: 'confirm', winner, show_name: showName, details } }).then((r) => r, () => ({ data: null, error: null }));
  if ((data as { ok?: unknown } | null)?.ok === true) return null;
  const context = (error as { context?: unknown } | null)?.context;
  const reply = context instanceof Response ? await context.json().catch(() => null) : data;
  return said(String((reply as { code?: unknown } | null)?.code ?? 'offline'));
}

export const drawPage = (id?: string) => (id ? `/prize-draw/?id=${id}` : '/prize-draw/');
/** The one real way to earn a ticket, with the numbers of this draw. */
export const earnRule = (prize: Pick<FullPrize, 'per' | 'min_job_kobo'>): string =>
  `1 ticket for every ${prize.per === 1 ? 'friend who joins and finishes' : `${prize.per} friends who join and finish`} a first paid job${prize.min_job_kobo > 0 ? ` of at least ${naira(prize.min_job_kobo)}` : ''}`;
export const ticketLine = (n: number, verb: 'have' | 'had' = 'have') => `You ${verb} ${n === 0 ? 'no tickets' : n === 1 ? '1 ticket' : `${n} tickets`}`;
export const nextLine = (more: number | null) => (more === null || more === 0 ? null : `${more} more ${more === 1 ? 'friend' : 'friends'} to go for your next ticket`);
export const lagosTime = (iso: string) => new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
export const STEP: Record<string, string> = {
  READY: 'Ready', OUT_FOR_DELIVERY: 'Out for delivery', READY_FOR_PICKUP: 'Ready for pickup in Lekki', HANDED_OVER: 'Handed over', PAID: 'Paid to your bank account', VOUCHER_SENT: 'Voucher sent',
};
/** Works the finished draw out again on the reader's own phone, from what the page shows. Nothing is sent anywhere. */
export async function checkDraw(d: Pick<PublicDraw, 'draw' | 'seed_commitment' | 'entries_hash' | 'tickets'>): Promise<{ say: string; ok: boolean }[]> {
  if (!d.draw || !d.tickets?.length) return [];
  const sha = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const last = await sha(`${d.draw.seed}${d.entries_hash ?? ''}${d.draw.drand_value ?? ''}`);
  return [
    { say: 'The seed is the one we promised before the first ticket', ok: (await sha(d.draw.seed)) === d.seed_commitment },
    { say: 'The ticket list is the one that was locked', ok: (await sha(d.tickets.join(','))) === d.entries_hash },
    { say: 'The numbers give the ticket that was drawn', ok: d.tickets[Number(BigInt(`0x${last}`) % BigInt(d.tickets.length))] === d.draw.winning_ticket },
  ];
}
export const PLACE: Record<z.infer<typeof winnerStatus>, string> = {
  NOTIFIED: 'waiting for the person to confirm', VERIFIED: 'confirmed', FULFILLED: 'prize given', UNCLAIMED: 'not confirmed in time, passed on', FORFEITED: 'passed on',
};
