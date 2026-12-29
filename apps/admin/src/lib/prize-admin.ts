import { z } from 'zod';
import { readSetting } from './usage-settings';

const count = z.number().int();
export const CHECKS = ['legal', 'key', 'terms', 'image', 'seed', 'dates', 'alone'] as const;
const campaignSchema = z.object({
  id: z.string(), title: z.string(), description: z.string(), prize_type: z.enum(['PHYSICAL', 'CASH', 'VOUCHER']), prize_value_kobo: count, period_months: count, starts_on: z.string(), ends_at: z.string(), closes_at: z.string(),
  status: z.enum(['DRAFT', 'LIVE', 'CLOSED', 'DRAWN', 'FULFILLED', 'CANCELLED']), max_entries_per_user: count, min_job_value_kobo: count, entries_per_referrals: count, eligible_mode: z.enum(['buyer', 'vendor', 'both']),
  terms_version: count, terms_text: z.string(), seed_commitment: z.string().nullable(), free_entry_enabled: z.boolean(), frozen_at: z.string().nullable(), entries_hash: z.string().nullable(), drand_round: count.nullable(),
  cancel_reason: z.string().nullable(), entries: count, removed: count, checks: z.record(z.enum(CHECKS), z.boolean()),
  image: z.object({ id: z.string(), path: z.string(), thumb: z.string(), alt: z.string(), status: z.string() }).nullable(),
});
export const prizeSchema = z.object({
  on: z.boolean(),
  key: z.object({ ready: z.boolean(), seen_at: z.string().nullable(), unreadable: count }),
  signoffs: z.array(z.object({ id: z.string(), at: z.string(), note: z.string(), document: z.string().nullable() })),
  campaigns: z.array(campaignSchema),
});
export type PrizeData = z.infer<typeof prizeSchema>;
export type PrizeCampaign = z.infer<typeof campaignSchema>;

/** What staff must know about the key, or null when all is well. The key itself is never sent here. */
export const keyWords = (key: PrizeData['key']): string | null => {
  if (!key.ready) return key.seen_at === null || Date.now() - Date.parse(key.seen_at) < 3_600_000
    ? 'The secret PRIZE_WINNER_KEY is not set on the server. No draw can go live and no winner can send details until it is. The steps are in DEPLOY.md.'
    : 'The server has not reported its key for over an hour, so no draw can go live. Check on the Health page that the jobs are running.';
  return key.unreadable > 0 ? `${key.unreadable} winners’ details were locked with a key that is no longer on the server. Put that key back, or ask those winners again.` : null;
};
export const PRIZE_TYPE = { PHYSICAL: 'An item', CASH: 'Cash', VOUCHER: 'A voucher' } as const;
export const PRIZE_SIDE = { buyer: 'Buyers', vendor: 'Vendors', both: 'Buyers and vendors' } as const;
export const PRIZE_STATUS = { DRAFT: 'Draft', LIVE: 'Live', CLOSED: 'Closed', DRAWN: 'Drawn', FULFILLED: 'Prize given', CANCELLED: 'Cancelled' } as const;
export const CHECK_WORDS: Record<(typeof CHECKS)[number], [string, string]> = {
  legal: ['Legal sign-off recorded', 'Record the lawyer’s written answer first.'],
  key: ['Key for winners’ details set', 'Set the secret PRIZE_WINNER_KEY on the server. The steps are in DEPLOY.md.'],
  terms: ['Terms written', 'Write the terms of this draw.'],
  image: ['Picture scanned and described', 'Send a picture, wait for the scan and describe it.'],
  seed: ['Seed made', 'Make the seed. Only its hash is shown.'],
  dates: ['Entries can still open', 'The dates are over. Choose a later start.'],
  alone: ['No other live draw for these people', 'Another draw is live for the same side.'],
};

export type PrizeForm = {
  title: string; description: string; prize_type: PrizeCampaign['prize_type']; value: string; months: string; starts_on: string; cap: string; min_job: string; friends: string;
  eligible_mode: PrizeCampaign['eligible_mode']; terms_text: string; free_entry_enabled: boolean;
};
const naira = (kobo: number) => String(kobo / 100);
export const prizeForm = (c?: PrizeCampaign): PrizeForm => ({
  title: c?.title ?? '', description: c?.description ?? '', prize_type: c?.prize_type ?? 'PHYSICAL', value: c ? naira(c.prize_value_kobo) : '', months: String(c?.period_months ?? 1), starts_on: c?.starts_on ?? '',
  cap: String(c?.max_entries_per_user ?? 3), min_job: naira(c?.min_job_value_kobo ?? 0), friends: String(c?.entries_per_referrals ?? 5), eligible_mode: c?.eligible_mode ?? 'buyer', terms_text: c?.terms_text ?? '', free_entry_enabled: c?.free_entry_enabled ?? false,
});
/** What the server takes, or the first thing that is wrong. Money becomes kobo here, without floats. */
export function prizeFields(f: PrizeForm): Record<string, unknown> | string {
  const value = readSetting('naira', f.value);
  const job = readSetting('naira', f.min_job);
  const [months, cap, friends] = [f.months, f.cap, f.friends].map((t) => readSetting('count', t));
  if (f.title.trim().length < 3) return 'Write a title of at least 3 letters.';
  if (!value) return 'Write what the prize is worth, in naira.';
  if (!months || months > 3) return 'The period is 1 to 3 months.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.starts_on)) return 'Choose the first day.';
  if (!cap || cap > 10) return 'Tickets for each person: 1 to 10.';
  if (!friends || friends > 50) return 'Friends for each ticket: 1 to 50.';
  if (job === null) return 'Write the smallest job that counts, in naira. 0 means any.';
  return {
    title: f.title.trim(), description: f.description.trim(), prize_type: f.prize_type, prize_value_kobo: value, period_months: months, starts_on: f.starts_on, max_entries_per_user: cap, min_job_value_kobo: job,
    entries_per_referrals: friends, eligible_mode: f.eligible_mode, terms_text: f.terms_text.trim(), free_entry_enabled: f.free_entry_enabled,
  };
}
/** The first day after the draw period, worked out the way the server does it: the same day of a later month, or its last day. */
export function prizeEnd(startsOn: string, months: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startsOn);
  if (!m) return null;
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]) + months, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(Number(m[3]), last.getUTCDate()))).toISOString().slice(0, 10);
}

const PROBLEMS: readonly [string, string][] = [
  ['permission_denied', 'Your role cannot do this.'], ['reason_required', 'Write a reason of 5 to 300 characters.'], ['prize_locked', 'This draw can no longer be changed that way. Reload the page.'],
  ['second_admin_required', 'Another super admin must confirm. You asked for this draw.'], ['already_asked', 'This draw was already asked for.'], ['already_drawn', 'This draw was already run.'], ['too_early', 'Wait for three tries and one hour first.'],
  ['proof_required', 'Send a photo of the handover and wait for the scan.'], ['payment_ref_required', 'Write the bank reference.'], ['prize_mismatch', 'The seed or the ticket list does not match what was published. Nothing was drawn.'], ['not_found', 'There is nothing to open.'],
  ['fields_invalid', 'Something in the form is not allowed. Check each box.'], ['not_ready', 'The checklist is not complete.'], ['legal_signoff_required', 'Record the legal sign-off first.'],
  ['fresh_code_required', 'Sign in again with your authenticator code, then open the details within 10 minutes.'], ['key_missing', 'The secret PRIZE_WINNER_KEY is not set on the server. The steps are in DEPLOY.md.'],
  ['cannot_open', 'These details were locked with a key that is no longer on the server.'],
];
export const prizeProblem = (message: string): string => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'That did not work. Try again.';

/** Opens one winner's details on the server. Only the fields this prize needs come back. */
export async function openDetails(client: { functions: { invoke: (name: string, options: { body: Record<string, unknown> }) => Promise<{ data: unknown; error: unknown }> } }, winner: string, reason: string): Promise<{ details: Record<string, string> | null; problem: string | null }> {
  const { data, error } = await client.functions.invoke('prize-details', { body: { action: 'open', winner, reason } }).catch(() => ({ data: null, error: null }));
  const good = z.object({ ok: z.literal(true), details: z.record(z.string()) }).safeParse(data);
  if (good.success) return { details: good.data.details, problem: null };
  const context = (error as { context?: unknown } | null)?.context;
  const reply = context instanceof Response ? await context.json().catch(() => null) : data;
  return { details: null, problem: prizeProblem(String((reply as { code?: unknown } | null)?.code ?? '')) };
}

export const drawSchema = z.array(z.object({
  campaign_id: z.string(), status: z.enum(['ASKED', 'APPROVED', 'DRAWN', 'NO_ENTRIES']), mine: z.boolean(), asked_at: z.string(), approved_at: z.string().nullable(), run_at: z.string().nullable(), tries: count, can_reduce: z.boolean(),
  reduced: z.boolean(), entries_count: count.nullable(), winning_ticket: count.nullable(),
  winners: z.array(z.object({
    id: z.string(), user_id: z.string(), ticket: count, place: count, status: z.enum(['NOTIFIED', 'VERIFIED', 'FULFILLED', 'UNCLAIMED', 'FORFEITED']), claim_by: z.string(), reason: z.string().nullable(), has_details: z.boolean(), proof: z.string().nullable(),
    steps: z.array(z.object({ step: z.string(), at: z.string(), payment_ref: z.string().nullable(), tax_note: z.string().nullable() })),
  })),
}));
export type PrizeDraw = z.infer<typeof drawSchema>[number];
export type PrizeWinner = PrizeDraw['winners'][number];
export const WINNER_STATUS: Record<PrizeWinner['status'], string> = { NOTIFIED: 'Waiting for the person to confirm', VERIFIED: 'Confirmed', FULFILLED: 'Prize given', UNCLAIMED: 'Not confirmed in time', FORFEITED: 'Passed on by staff' };
export const STEPS: Record<PrizeCampaign['prize_type'], [string, string][]> = {
  PHYSICAL: [['READY', 'Ready'], ['OUT_FOR_DELIVERY', 'Out for delivery'], ['READY_FOR_PICKUP', 'Ready for pickup in Lekki'], ['HANDED_OVER', 'Handed over']],
  CASH: [['PAID', 'Paid']],
  VOUCHER: [['VOUCHER_SENT', 'Voucher sent']],
};
export const stepName = (step: string): string => Object.values(STEPS).flat().find(([key]) => key === step)?.[1] ?? step;
export const DETAIL: Record<string, string> = { name: 'Name', phone: 'Phone', way: 'Delivery or pickup', address: 'Address', bank: 'Bank', account: 'Account number' };

/** A starting point for the lawyer. Square brackets must be filled in. The page adds DRAFT FOR LAWYER until a sign-off is recorded. */
export const TERMS_START = `1. Who runs it. [Company name and address]. Contact: [email or phone].
2. Who may enter. People aged 18 or older with a verified number on AskAlert. AskAlert staff may not enter.
3. How you get a ticket. You get one ticket for every [5] friends who join with your code and finish a paid job, up to [3] tickets. There is no fee to enter.
4. How a ticket is removed. If a friend's job is refunded or lost in a dispute, or a rule was broken, the ticket is removed before entries close.
5. When. Entries close 48 hours before the end date shown on the draw page.
6. How the ticket is drawn. A computer picks it from a sealed seed, the list of tickets and a public random number. Anyone can check the result on the results page.
7. One prize. One ticket is drawn. We tell that person in the app and by email. They have 7 days to confirm. After that the prize goes to the next ticket.
8. The prize cannot be changed for money unless the draw says so. [Tax on the prize]
9. Your details. We ask for delivery or bank details only after the draw, and remove them 30 days after the prize is given.
10. We may cancel a draw before it is run and will say why on the draw page.
11. Free entry. [Remove this line, or say how to use it if it is on]`;
