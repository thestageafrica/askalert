/** The Prize Draw as the server reports it, and the words for it. */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import type { SignUpSide } from './referral-code';

const n = z.number().int();
const prizeType = z.enum(['PHYSICAL', 'CASH', 'VOUCHER']);
const winnerStatus = z.enum(['NOTIFIED', 'VERIFIED', 'FULFILLED', 'UNCLAIMED', 'FORFEITED']);
export const prizeCardSchema = z.object({
  id: z.string(), title: z.string(), description: z.string(), prize_type: prizeType, value_kobo: n, closes_at: z.string(), ends_at: z.string(), status: z.string(), open: z.boolean(),
  image: z.object({ path: z.string(), alt: z.string() }).nullable(), terms_version: n, agreed: z.boolean(), tickets: z.array(z.object({ n, new: z.boolean() })), total: n, cap: n, ready: z.boolean(), more: n.nullable(),
  can_enter: z.boolean(), free_entry: z.boolean(), winning_ticket: n.nullable(),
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
const count = (value: number, one: string) => `${value.toLocaleString('en-NG')} ${one}${value === 1 ? '' : 's'}`;
export const ticketLine = (prize: Pick<PrizeCard, 'tickets' | 'total'>) => `You have ${count(prize.tickets.length, 'ticket')} of ${prize.total.toLocaleString('en-NG')}`;
export const nextLine = (more: number | null) => (more === null || more === 0 ? null : `Next ticket in ${more} more cleared ${more === 1 ? 'friend' : 'friends'}`);
export const lagosTime = (iso: string) => new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
export const STEP: Record<string, string> = {
  READY: 'Ready', OUT_FOR_DELIVERY: 'Out for delivery', READY_FOR_PICKUP: 'Ready for pickup in Lekki', HANDED_OVER: 'Handed over', PAID: 'Paid to your bank account', VOUCHER_SENT: 'Voucher sent',
};
export const PLACE: Record<z.infer<typeof winnerStatus>, string> = {
  NOTIFIED: 'waiting for the person to confirm', VERIFIED: 'confirmed', FULFILLED: 'prize given', UNCLAIMED: 'not confirmed in time, passed on', FORFEITED: 'passed on',
};
