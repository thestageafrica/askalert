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
  kind: z.enum(['WHATSAPP_REQUEST', 'CREDIT', 'FEE_WAIVER', 'STARTER_DISCOUNT', 'STARTER_PLAN']),
  amount_minor: z.number().int(),
  left_minor: z.number().int(),
});
const stepSchema = z.object({ step: z.number().int(), needs, need: z.number().int(), have: z.number().int(), rewards: z.array(rewardSchema), status: z.enum(['locked', 'in_progress', 'done']) });
const friendSchema = z.object({ n: z.number().int(), status: z.enum(['JOINED', 'ACTIVE', 'FIRST_JOB_PAID', 'CLEARED', 'REVERSED']), name: z.string().nullable(), joined_at: z.string(), checking: z.boolean() });
const off = z.object({ on: z.literal(false) });
export const trackSchema = z.discriminatedUnion('on', [
  off,
  z.object({
    on: z.literal(true), next: z.number().int().nullable(), steps: z.array(stepSchema), friends: z.array(friendSchema),
    paused: z.boolean(), budget_used: z.boolean(), under_review: z.boolean().optional(), share_name: z.boolean(), invited: z.boolean(),
    share_text: z.string(), reward_days: z.number().int(), wait_days: z.number().int(),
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
  const one = step.need === 1;
  return step.needs === 'active' ? `${step.need} ${count(step.need)} ${one ? 'joins and uses' : 'join and use'} AskAlert` : `${step.need} ${count(step.need)} ${one ? 'finishes' : 'finish'} a first paid job`;
}
export function progressText(step: Pick<TrackStep, 'needs' | 'need' | 'have'>): string {
  return step.needs === 'verified' ? `${step.have} of ${step.need}` : `${step.have} of ${step.need} ${count(step.need)}`;
}
