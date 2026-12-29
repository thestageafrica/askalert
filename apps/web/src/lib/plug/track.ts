/** Plug Track as the server reports it, and the words for it. Nothing here works out a status by itself. */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import type { SignUpSide } from './referral-code';

const needs = z.enum(['verified', 'active', 'cleared']);
const rewardSchema = z.object({
  text: z.string(),
  status: z.enum(['locked', 'in_progress', 'waiting', 'earned', 'used', 'expired', 'reversed', 'not_new', 'not_given']),
  date: z.string().nullable(),
  new: z.boolean(),
});
const stepSchema = z.object({ step: z.number().int(), needs, need: z.number().int(), have: z.number().int(), rewards: z.array(rewardSchema), status: z.enum(['locked', 'in_progress', 'done']) });
const friendSchema = z.object({ n: z.number().int(), status: z.enum(['JOINED', 'ACTIVE', 'FIRST_JOB_PAID', 'CLEARED', 'REVERSED']), name: z.string().nullable() });
const off = z.object({ on: z.literal(false) });
export const trackSchema = z.discriminatedUnion('on', [
  off,
  z.object({
    on: z.literal(true), next: z.number().int().nullable(), steps: z.array(stepSchema), friends: z.array(friendSchema),
    paused: z.boolean(), budget_used: z.boolean(), share_name: z.boolean(), invited: z.boolean(),
  }),
]);
const bannerSchema = z.discriminatedUnion('on', [off, z.object({ on: z.literal(true), step: z.number().int(), total: z.number().int(), needs, have: z.number().int(), need: z.number().int() })]);

export type Track = Extract<z.infer<typeof trackSchema>, { on: true }>;
export type TrackStep = Track['steps'][number];
export type TrackReward = TrackStep['rewards'][number];
export type TrackFriend = Track['friends'][number];
export type Banner = Extract<z.infer<typeof bannerSchema>, { on: true }>;

async function call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const client = authClient() as unknown as SupabaseClient | null;
  const { data, error } = (await client?.rpc(name, args)) ?? { data: null, error: true };
  return error ? undefined : data;
}
export async function loadTrack(mode: SignUpSide): Promise<z.infer<typeof trackSchema> | null> {
  const parsed = trackSchema.safeParse(await call('my_plug_track', { p_mode: mode }).catch(() => null));
  return parsed.success ? parsed.data : null;
}
export async function loadBanner(mode: SignUpSide): Promise<Banner | null> {
  const parsed = bannerSchema.safeParse(await call('my_plug_banner', { p_mode: mode }).catch(() => null));
  return parsed.success && parsed.data.on ? parsed.data : null;
}
export const hideBanner = () => call('plug_hide_banner').catch(() => undefined);
export const markSeen = (mode: SignUpSide) => call('plug_seen_reward', { p_mode: mode }).catch(() => undefined);
export const shareName = async (on: boolean): Promise<boolean> => (await call('plug_share_name', { p_on: on }).catch(() => undefined)) !== undefined;
export const takeInviteCard = async (moment: 'job' | 'rating'): Promise<boolean> => (await call('plug_invite_card', { p_moment: moment }).catch(() => false)) === true;

export const plugHome = (mode: SignUpSide): string => (mode === 'vendor' ? '/vendor/plug/' : '/app/plug/');

const count = (n: number) => (n === 1 ? 'friend' : 'friends');
export function requirement(step: Pick<TrackStep, 'needs' | 'need' | 'step'>): string {
  if (step.needs === 'verified') return 'Verify your WhatsApp number';
  if (step.step === 6) return `${step.need} friends finish a first paid job: a place in the Prize Draw`;
  return step.needs === 'active' ? `${step.need} ${count(step.need)} joined and used AskAlert` : `${step.need} ${count(step.need)} finished a first paid job`;
}
export function progressText(step: Pick<TrackStep, 'needs' | 'need' | 'have'>): string {
  return step.needs === 'verified' ? `${step.have} of ${step.need}` : `${step.have} of ${step.need} ${count(step.need)}`;
}

const day = (value: string) => new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));
export function rewardStatus(reward: TrackReward, step: Pick<TrackStep, 'needs' | 'need' | 'have'>): string {
  switch (reward.status) {
    case 'locked': return 'Locked';
    case 'in_progress': return `In progress: ${progressText(step)}`;
    case 'waiting': return reward.date ? `Waiting to clear on ${day(reward.date)}` : 'Waiting to clear. Your friend’s job is being checked.';
    case 'earned': return reward.date ? `Earned. Use it by ${day(reward.date)}` : 'Earned';
    case 'used': return 'Used';
    case 'expired': return 'Expired';
    case 'reversed': return 'Reversed, because a friend’s job was refunded or did not count';
    case 'not_new': return 'Only for a number that is new to AskAlert';
    case 'not_given': return 'Reached, but we could not add the reward. It is added when there is room in the budget.';
  }
}
export const FRIEND_STATUS: Record<TrackFriend['status'], string> = {
  JOINED: 'Joined', ACTIVE: 'Active', FIRST_JOB_PAID: 'First job done', CLEARED: 'Cleared', REVERSED: 'Reversed',
};
