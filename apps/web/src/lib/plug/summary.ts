/** The words and sums on the Plug Track page. Every amount and date comes from the server; this file only adds up and explains. */
import { countOf } from '@askalert/core';
import { formatNaira } from '@askalert/payments/browser';
import type { Track, TrackFriend, TrackReward, TrackStep } from './track';

const DAY_MS = 86_400_000;
const SOON_DAYS = 14;
export const naira = (minor: number): string => formatNaira({ amountKobo: minor, currency: 'NGN' }).replace(/\.00$/, '');
export const longDay = (iso: string): string => new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
export const shortDay = (iso: string): string => new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short' }).format(new Date(iso));

/** Money off a plan and a free month are rewards too, but they are not credit, so they are never added to it. */
export const isCredit = (reward: Pick<TrackReward, 'kind'>): boolean => reward.kind !== 'STARTER_DISCOUNT' && reward.kind !== 'STARTER_PLAN';

export type Summary = {
  earned: number;
  left: number;
  toUnlock: number;
  /** The first day on which credit that is still there ends. */
  useBy: string | null;
  warning: string | null;
  done: number;
  allDone: boolean;
};

export function summary(steps: readonly TrackStep[], now: number): Summary {
  const credit = steps.flatMap((step) => step.rewards).filter(isCredit);
  const sum = (some: TrackReward[], of: 'amount_minor' | 'left_minor') => some.reduce((total, reward) => total + reward[of], 0);
  const live = credit.filter((r) => r.status === 'earned' && r.left_minor > 0 && r.date).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const ended = credit.filter((r) => r.status === 'expired' && r.date).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const first = live[0];
  const soon = first?.date && Date.parse(first.date) - now <= SOON_DAYS * DAY_MS ? first : null;
  const last = ended[0];
  const done = steps.filter((step) => step.status === 'done').length;
  return {
    earned: sum(credit.filter((r) => r.status === 'earned' || r.status === 'used'), 'amount_minor'),
    left: sum(live, 'left_minor'),
    toUnlock: sum(credit.filter((r) => ['locked', 'in_progress', 'waiting'].includes(r.status)), 'amount_minor'),
    useBy: first?.date ?? null,
    warning: soon?.date ? `${naira(soon.left_minor)} ends on ${longDay(soon.date)}. Use it before then.` : last?.date ? `A reward of ${naira(last.amount_minor)} ended on ${longDay(last.date)}.` : null,
    done, allDone: steps.length > 0 && done === steps.length,
  };
}

/** One short line under the big amount. Only what is true for this person is in it. */
export function heroLine(s: Summary): string {
  return [
    s.left > 0 && s.left < s.earned ? `${naira(s.left)} still to use` : null,
    s.toUnlock > 0 ? `${naira(s.toUnlock)} more to unlock` : null,
    s.useBy ? `use it by ${longDay(s.useBy)}` : null,
  ].filter(Boolean).join(' · ');
}

const people = (n: number) => (n === 1 ? '1 friend' : `${n} friends`);
export const segmentLabel = (step: Pick<TrackStep, 'needs' | 'need'>): string =>
  step.needs === 'verified' ? 'Verify' : step.needs === 'active' ? people(step.need) : step.need === 1 ? '1 job' : `${step.need} jobs`;

export function rewardAmount(reward: TrackReward): string {
  if (reward.kind === 'STARTER_PLAN') return 'Free month';
  return reward.kind === 'STARTER_DISCOUNT' ? `${naira(reward.amount_minor)} off` : naira(reward.amount_minor);
}

const unlocks = (step: Pick<TrackStep, 'needs' | 'need'>): string =>
  step.needs === 'active' ? `Unlocks when ${people(step.need)} ${step.need === 1 ? 'has' : 'have'} used AskAlert` : `Unlocks when ${people(step.need)} ${step.need === 1 ? 'has' : 'have'} finished a paid job`;

/** The one line under a step. A step has one reward, or two that move together. */
export function stepLine(step: TrackStep): string {
  const said = (status: TrackReward['status']) => step.rewards.find((reward) => reward.status === status);
  const waiting = said('waiting');
  if (waiting) return waiting.date ? `Waiting to clear on ${longDay(waiting.date)}` : 'Waiting to clear. Your friend’s job is being checked';
  if (step.status === 'locked') return unlocks(step);
  if (step.status === 'in_progress') return 'In progress';
  const earned = said('earned');
  if (earned) return earned.date ? `Done · use by ${longDay(earned.date)}` : 'Done';
  const expired = said('expired');
  if (expired) return expired.date ? `Done · ended on ${longDay(expired.date)}` : 'Done · ended';
  if (said('reversed')) return 'Taken back: a friend’s job was refunded or did not count';
  if (said('not_new')) return 'Done · the reward is only for a number that is new to AskAlert';
  if (said('not_given')) return 'Done · the reward is added when there is room in the budget';
  return said('used') ? 'Done · used' : 'Done';
}

/** The whole rule for one step, for the sheet that opens on a tap. */
export function stepRules(step: TrackStep, track: Pick<Track, 'reward_days' | 'wait_days'>): string[] {
  const kinds = step.rewards.map((reward) => reward.kind);
  const rules =
    step.needs === 'verified' ? ['Verify your WhatsApp number. The reward is only for a number that is new to AskAlert.']
    : step.needs === 'active' ? [
        `${people(step.need)} must join with your code or link, verify their own WhatsApp number, and send a request or make a booking.`,
        `A friend counts ${countOf(track.wait_days, 'day')} after they verify their number. A friend who joins as a vendor also needs an approved account.`,
      ] : [
        `${people(step.need)} must join with your code or link and finish a first job that is paid on AskAlert.`,
        'The job counts once the time to report a problem with it has passed.',
      ];
  if (step.step === 6) rules.push('This gives a ticket in the Prize Draw, not credit.');
  if (kinds.includes('STARTER_DISCOUNT')) rules.push('The discount comes off the next plan you pay for.');
  if (kinds.includes('STARTER_PLAN')) rules.push('The free month starts by itself, or when the plan you have now ends.');
  if (kinds.some((kind) => kind !== 'STARTER_PLAN')) rules.push(`You have ${countOf(track.reward_days, 'day')} to use it from the day you get it. The last day shows on this page.`);
  if (step.needs !== 'verified') rules.push('A reward is taken back if a friend’s job is refunded or does not count. Credit you have already spent is not charged.');
  return rules;
}

export type Pill = { text: string; tone: 'wait' | 'good' | 'off'; why: string | null };
export function friendPill(friend: Pick<TrackFriend, 'status' | 'checking'>): Pill {
  if (friend.status === 'REVERSED') return { text: 'Not counted', tone: 'off', why: 'Their job was refunded or did not count' };
  if (friend.checking) return { text: 'Being checked', tone: 'wait', why: null };
  return friend.status === 'JOINED' ? { text: 'Waiting to use AskAlert', tone: 'wait', why: null } : { text: 'Counted', tone: 'good', why: null };
}
export const initials = (friend: Pick<TrackFriend, 'n' | 'name'>): string => (friend.name ? friend.name.slice(0, 1).toUpperCase() : `F${friend.n}`);
