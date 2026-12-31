/** Trust flags as the server reports them, and the words staff read. */
import { countOf } from '@askalert/core';
import { z } from 'zod';

const n = z.coerce.number();
const severity = z.enum(['critical', 'high', 'medium', 'low']);
export type Severity = z.infer<typeof severity>;
export const SEVERITY: Record<Severity, { label: string; tone: 'danger' | 'warning' | 'info' | 'neutral' }> = {
  critical: { label: 'Critical', tone: 'danger' }, high: { label: 'High', tone: 'warning' }, medium: { label: 'Medium', tone: 'info' }, low: { label: 'Low', tone: 'neutral' },
};
export const ACTIONS: Record<string, string> = {
  flag: 'Show to staff only', block_ip: 'Block sign-in from that address for a while', step_up: 'Ask for the second step again', hold_rewards: 'Plug and Prize Draw rewards wait', restrict: 'Pause one feature for a while', suspend: 'Suspend for a while',
};
const evidence = z.record(z.unknown());
const rowSchema = z.object({ id: z.string(), rule: z.string(), title: z.string(), severity, score: n, evidence, people: n, action: z.string(), acted: z.boolean(), status: z.string(), at: z.string() });
export type FlagRow = z.infer<typeof rowSchema>;
export const centerSchema = z.object({
  on: z.boolean(), enforce: z.boolean(), auto_suspend: z.boolean(), can_act: z.boolean(), can_edit: z.boolean(),
  counts: z.object({ critical: n, high: n, medium: n, low: n }), rules: z.array(z.object({ key: z.string(), name: z.string() })), rows: z.array(rowSchema),
});
export type Center = z.infer<typeof centerSchema>;
export const flagSchema = z.object({
  id: z.string(), rule: z.string(), title: z.string(), explains: z.string(), severity, score: n, strong: n, evidence, action: z.string(), acted: z.boolean(), status: z.string(), first_at: z.string(), at: z.string(), reason: z.string(),
  decided_at: z.string().nullable(), by: z.string().nullable(), can_act: z.boolean(), raw_ip: z.boolean(), safe_kind: z.enum(['device', 'network']).nullable(),
  people: z.array(z.object({ user_id: z.string(), joined: z.string(), state: z.string(), held: z.boolean() })),
  timeline: z.array(z.object({ id: n, kind: z.string(), user_id: z.string().nullable(), at: z.string(), times: n, ip: z.string().nullable(), net: z.string().nullable(), device: z.string(), browser: z.string(), os: z.string(), country: z.string(), network: z.string() })),
});
export type Flag = z.infer<typeof flagSchema>;
export const settingsSchema = z.object({
  on: z.boolean(), enforce: z.boolean(), auto_suspend: z.boolean(), can_edit: z.boolean(), last_run: z.string().nullable(), events_today: n,
  rules: z.array(z.object({ key: z.string(), name: z.string(), explains: z.string(), severity, score: n, threshold: n, minutes: n, action: z.string(), feature: z.string(), enabled: z.boolean(),
    defaults: z.object({ threshold: n, minutes: n, severity, score: n, action: z.string(), enabled: z.boolean() }).nullish() })),
  safe: z.array(z.object({ id: z.string(), kind: z.string(), name: z.string(), reason: z.string(), until: z.string(), by: z.string().nullable() })),
});
export type TrustSettings = z.infer<typeof settingsSchema>;
export type Rule = TrustSettings['rules'][number];
export const personSchema = z.object({
  on: z.boolean(), held: z.boolean(), linked: z.array(z.object({ user_id: z.string(), device: z.boolean(), bank: z.boolean(), state: z.string() })),
  flags: z.array(z.object({ id: z.string(), title: z.string(), severity, at: z.string() })),
});
export type TrustPerson = z.infer<typeof personSchema>;

export const KINDS: Record<string, string> = {
  sign_up: 'Joined', sign_in: 'Signed in', failed_sign_in: 'Failed sign-in', verify_phone: 'Checked a WhatsApp number', payment: 'Started a payment', bank_change: 'Changed the payout bank account',
  plug_invite: 'Joined with a Plug code', plug_reward: 'Plug reward made', prize_entry: 'Prize Draw ticket', payout_request: 'Payout made',
};
const SIGNALS: Record<string, string> = { same_device: 'same device', same_bank_account: 'same bank account', same_identity: 'same identity check', same_card: 'same card' };

export function span(minutes: number): string {
  return minutes % 1440 === 0 ? countOf(minutes / 1440, 'day') : minutes % 60 === 0 ? countOf(minutes / 60, 'hour') : countOf(minutes, 'minute');
}

/** One short line under the title: what was counted, never a raw value. */
export function evidenceLine(row: Pick<FlagRow, 'evidence' | 'people'>): string {
  const e = row.evidence;
  const num = (key: string) => (typeof e[key] === 'number' ? (e[key] as number) : Number(e[key] ?? 0));
  return [
    num('tries') ? countOf(num('tries'), 'failed try', 'failed tries') : num('count') ? countOf(num('count'), 'time') : countOf(row.people, 'account'),
    num('minutes') ? `in ${span(num('minutes'))}` : num('days') ? `in ${countOf(num('days'), 'day')}` : null,
    Array.isArray(e.signals) && e.signals.length > 0 ? e.signals.map((s) => SIGNALS[String(s)] ?? String(s)).join(', ') : null,
  ].filter(Boolean).join(' · ');
}

export const actionLine = (row: Pick<FlagRow, 'action' | 'acted'>, enforce: boolean): string =>
  row.acted ? `Done: ${(ACTIONS[row.action] ?? row.action).toLowerCase()}` : row.action === 'flag' ? 'Shown to staff only' : enforce ? `Not done yet: ${(ACTIONS[row.action] ?? row.action).toLowerCase()}` : `Would have: ${(ACTIONS[row.action] ?? row.action).toLowerCase()}`;

/** What the server allows for a rule. The server checks it again. */
export function allowedActions(rule: Pick<Rule, 'key' | 'feature'>): string[] {
  if (rule.key === 'failed_sign_ins') return ['flag', 'block_ip'];
  if (rule.key === 'invite_network' || rule.key === 'signup_burst_network') return ['flag'];
  return ['flag', 'step_up', 'hold_rewards', ...(rule.feature ? ['restrict'] : []), ...(rule.key === 'ban_evasion' ? ['suspend'] : [])];
}
export const allowedSeverities = (rule: Pick<Rule, 'key'>): Severity[] => (rule.key === 'ban_evasion' ? ['low', 'medium', 'high', 'critical'] : ['low', 'medium', 'high']);
