import { z } from 'zod';
import { readSetting } from './usage-settings';

const count = z.number().int();
export const CHECKS = ['legal', 'terms', 'image', 'seed', 'dates', 'alone'] as const;
const campaignSchema = z.object({
  id: z.string(), title: z.string(), description: z.string(), prize_type: z.enum(['PHYSICAL', 'CASH', 'VOUCHER']), prize_value_kobo: count, period_months: count, starts_on: z.string(), ends_at: z.string(), closes_at: z.string(),
  status: z.enum(['DRAFT', 'LIVE', 'CLOSED', 'DRAWN', 'FULFILLED', 'CANCELLED']), max_entries_per_user: count, min_job_value_kobo: count, entries_per_referrals: count, eligible_mode: z.enum(['buyer', 'vendor', 'both']),
  terms_version: count, terms_text: z.string(), seed_commitment: z.string().nullable(), free_entry_enabled: z.boolean(), frozen_at: z.string().nullable(), entries_hash: z.string().nullable(), drand_round: count.nullable(),
  cancel_reason: z.string().nullable(), entries: count, removed: count, checks: z.record(z.enum(CHECKS), z.boolean()),
  image: z.object({ id: z.string(), path: z.string(), thumb: z.string(), alt: z.string(), status: z.string() }).nullable(),
});
export const prizeSchema = z.object({
  on: z.boolean(),
  signoffs: z.array(z.object({ id: z.string(), at: z.string(), note: z.string(), document: z.string().nullable() })),
  campaigns: z.array(campaignSchema),
});
export type PrizeData = z.infer<typeof prizeSchema>;
export type PrizeCampaign = z.infer<typeof campaignSchema>;

export const PRIZE_TYPE = { PHYSICAL: 'An item', CASH: 'Cash', VOUCHER: 'A voucher' } as const;
export const PRIZE_SIDE = { buyer: 'Buyers', vendor: 'Vendors', both: 'Buyers and vendors' } as const;
export const PRIZE_STATUS = { DRAFT: 'Draft', LIVE: 'Live', CLOSED: 'Closed', DRAWN: 'Drawn', FULFILLED: 'Prize given', CANCELLED: 'Cancelled' } as const;
export const CHECK_WORDS: Record<(typeof CHECKS)[number], [string, string]> = {
  legal: ['Legal sign-off recorded', 'Record the lawyer’s written answer first.'],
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
  ['fields_invalid', 'Something in the form is not allowed. Check each box.'], ['not_ready', 'The checklist is not complete.'], ['legal_signoff_required', 'Record the legal sign-off first.'],
];
export const prizeProblem = (message: string): string => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'That did not work. Try again.';
