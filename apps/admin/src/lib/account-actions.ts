/** Restrict, suspend, ban, restore and appeals, as the server reports them, and the words staff read. */
import { countOf } from '@askalert/core';
import { z } from 'zod';
import { adminRpc } from './admin-rpc';
import type { AskAlertSupabase } from '@askalert/db';

const n = z.coerce.number();
export const FEATURES = {
  create_request: 'Create requests', chat: 'Send chat messages', upload: 'Upload photos or voice', ask_direct: 'Ask one vendor directly', plug: 'Plug Track', prize: 'Prize Draw',
  payouts: 'Request payouts (vendor)', quotes: 'Send quotes (vendor)', reviews: 'Leave reviews',
} as const;
export const REASONS = {
  abuse: 'Abuse report', spam: 'Spam', fake_details: 'Fake details', unusual_activity: 'Unusual activity', payment_problem: 'Payment problem', rules: 'Rules broken', linked_account: 'Linked to a closed account', other: 'Other (add a note)',
} as const;
export const RESTORE_REASONS = { resolved: 'Settled', mistake: 'Our mistake', other: 'Other (add a note)' } as const;
export const ALL_REASONS: Record<string, string> = { ...REASONS, ...RESTORE_REASONS, appeal: 'Appeal' };
export type AccountAction = 'restrict' | 'suspend' | 'ban' | 'restore';
export const ACTION_WORDS: Record<string, string> = {
  restrict: 'Restricted', unrestrict: 'Restriction removed', suspend: 'Suspended', ban: 'Banned', restore: 'Restored', payouts_open: 'Payouts may go', payouts_wait: 'Payouts wait',
  appeal_upheld: 'Appeal upheld', appeal_overturned: 'Appeal overturned',
};
export const featureNames = (list: readonly string[]): string => list.map((f) => FEATURES[f as keyof typeof FEATURES] ?? f).join(', ');
export const day = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

export const accountSchema = z.object({
  mode: z.enum(['off', 'preview', 'on']), state: z.enum(['active', 'suspended', 'banned']), until: z.string().nullable(), since: z.string().nullable(), reason: z.string().nullable(), payouts_open: z.boolean(),
  can_act: z.boolean(), can_ban: z.boolean(), staff: z.boolean(), restrict_days: n, suspend_days: n,
  restrictions: z.array(z.object({ id: z.string(), feature: z.string(), until: z.string(), reason: z.string(), by: z.string() })),
  history: z.array(z.object({ id: z.string(), action: z.string(), features: z.array(z.string()), reason: z.string(), note: z.string(), link: z.string(), until: z.string().nullable(), at: z.string(), by: z.string() })),
  appeal: z.object({ id: z.string(), at: z.string() }).nullable(), would_block: n,
  open_bookings: z.array(z.object({ id: z.string(), status: z.string(), side: z.enum(['buyer', 'vendor']), at: z.string() })),
  waiting_payouts: z.object({ count: n, amount_minor: n }), open_refunds: n,
});
export type AccountView = z.infer<typeof accountSchema>;

/** The chips at the top of a person's page, from the same account record that blocks them. */
export function accountChips(view: Pick<AccountView, 'state' | 'restrictions' | 'appeal'> | null, other: { deleted: boolean; roleStopped: boolean }): Array<{ text: string; tone: 'success' | 'warning' | 'danger' | 'info' }> {
  if (other.deleted) return [{ text: 'Account deleted', tone: 'danger' }];
  const main = view?.state === 'banned' ? { text: 'Banned', tone: 'danger' as const }
    : view?.state === 'suspended' || other.roleStopped ? { text: 'Suspended', tone: 'danger' as const }
    : view && view.restrictions.length > 0 ? { text: 'Restricted', tone: 'warning' as const }
    : { text: 'Active', tone: 'success' as const };
  return view?.appeal ? [main, { text: 'Appeal waiting', tone: 'info' }] : [main];
}

export const appealsSchema = z.object({
  open: n, can_decide: z.boolean(), can_overturn_ban: z.boolean(),
  rows: z.array(z.object({
    id: z.string(), user_id: z.string(), body: z.string(), photos: z.array(z.string()), status: z.string(), sent_at: z.string(), decided_at: z.string().nullable(), answer: z.string(), by: z.string().nullable(),
    action: z.string(), features: z.array(z.string()), reason: z.string(), note: z.string(), until: z.string().nullable(), actioned_at: z.string(), earlier: n,
  })),
});
export type Appeals = z.infer<typeof appealsSchema>;
export type Appeal = Appeals['rows'][number];

const PROBLEMS: Record<string, string> = {
  super_admin_required: 'Only a super admin can do this.', not_authorised: 'Your role can look but not change this.', too_long_for_role: 'That is longer than Support may set. Ask a super admin.',
  staff_account: 'This is a staff account. Take the staff role away on the Staff page first.', not_yourself: 'You cannot do this to your own account.', choose_features: 'Choose at least one feature and a number of days.',
  note_required: 'Add a note of at least 5 characters.', reason_invalid: 'Choose a reason.', nothing_to_restore: 'There is nothing to restore on this account.', days_invalid: 'Choose 1 to 365 days.',
  flag_closed: 'Someone has already decided this flag. Refresh the page.', not_a_device: 'This flag is not about one device or network, so there is nothing to mark safe.', action_not_for_rule: 'That severity or action is not allowed for this rule.',
  appeal_closed: 'Someone has already answered this appeal. Refresh the page.', answer_required: 'Write an answer of at least 10 characters.', evidence_link: 'The link must start with https:// or /.', second_step_required: 'Your sign-in needs its second step again. Sign in once more.',
};
export const accountProblem = (message: string): string => PROBLEMS[Object.keys(PROBLEMS).find((code) => message.includes(code)) ?? ''] ?? 'It was not saved. Check your connection and try again.';

export async function run(client: AskAlertSupabase, fn: string, args: Record<string, unknown>): Promise<string | null> {
  const { error } = await adminRpc(client, fn, args);
  return error ? accountProblem(error.message) : null;
}

/** Ready answers. Staff may change the words before sending. */
export const ANSWERS: { overturn: Record<string, string>; uphold: Record<string, string> } = {
  overturn: {
    'We were wrong': 'We looked again and you are right. We are sorry. Your account works as before.',
    'Settled now': 'Thank you for explaining. We have looked at what you sent and your account works as before. Please follow the rules from now on.',
  },
  uphold: {
    'Decision stays': 'We looked at your account again and read what you sent. Our decision stays as it is.',
    'Stays until the end date': 'We looked at your account again and read what you sent. The pause stays until its end date. After that your account works again by itself.',
  },
};

export const modeWords = (view: Pick<AccountView, 'mode' | 'would_block'>): string | null =>
  view.mode === 'on' ? null
    : view.mode === 'preview' ? `Preview: actions are recorded and nothing is blocked. ${countOf(view.would_block, 'action')} would have been blocked in 30 days.`
    : 'The switch is off: actions are recorded, and nothing is blocked yet.';

/** The lengths offered. Support sees them up to its own limit, and the limit itself. */
export const pauseDays = (longest: number | null): number[] =>
  longest === null ? [1, 3, 7, 14, 30, 90, 365] : [...new Set([1, 3, 7, 14, 30, 90, longest])].filter((days) => days <= longest).sort((a, b) => a - b);
