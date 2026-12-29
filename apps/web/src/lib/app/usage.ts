/** Usage and billing history: ranges, meters, row wording and the CSV file. Figures come from the server. */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatNaira } from '@askalert/payments/browser';
import { authClient } from '../auth/supabase-auth';

export type UsageMode = 'buyer' | 'vendor';

export const PRESETS = [
  ['1d', '1 day'], ['2d', '2 days'], ['3d', '3 days'], ['7d', '7 days'], ['2w', '2 weeks'], ['3w', '3 weeks'],
  ['1m', '1 month'], ['2m', '2 months'], ['3m', '3 months'], ['6m', '6 months'], ['custom', 'Custom'],
] as const;
export type Preset = (typeof PRESETS)[number][0];

export const KINDS = [
  ['', 'All'], ['plan', 'Plan'], ['credits_spent', 'Credits spent'], ['credits_bought', 'Credits bought'],
  ['credits_earned', 'Earned'], ['allowance_used', 'Allowance'], ['credits_adjusted', 'Adjustments'],
] as const;

const rowSchema = z.object({
  id: z.string(),
  occurred_at: z.string(),
  kind: z.string(),
  feature_key: z.string().nullable(),
  quantity: z.number().int().nullable(),
  credits: z.number().int(),
  value_minor: z.number().int().nullable(),
  balance_after: z.number().int().nullable(),
  source: z.string(),
});
export type UsageRow = z.infer<typeof rowSchema>;

export const historySchema = z.object({ from: z.string(), to: z.string(), more: z.boolean(), rows: z.array(rowSchema) });

export const summarySchema = z.object({
  from: z.string(),
  to: z.string(),
  spent: z.number().int(),
  bought: z.number().int(),
  earned: z.number().int(),
  allowance_used: z.number().int(),
  paid_minor: z.number().int(),
  daily: z.array(z.object({ day: z.string(), spent: z.number().int(), used: z.number().int() })),
  plan: z.object({
    planName: z.string(),
    endsAt: z.string(),
    walletBalanceMinor: z.number().int(),
    bonusLeadAlerts: z.number().int(),
    limits: z.record(z.string(), z.unknown()),
    usage: z.record(z.string(), z.number()),
  }),
});
export type UsageSummary = z.infer<typeof summarySchema>;

export const money = (amountKobo: number): string => formatNaira({ amountKobo, currency: 'NGN' });

export const lagosTime = (iso: string): string =>
  new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

export const rangeLine = (from: string, to: string): string => `${lagosTime(from)} to ${lagosTime(to)}, Lagos time`;

/** A custom date means the whole Lagos day. */
export const lagosDay = (date: string, end: boolean): string => `${date}T${end ? '23:59:59' : '00:00:00'}+01:00`;

const FEATURES: Record<string, string> = {
  request: 'Request', create_request: 'Request', vendor_contact: 'Vendor contact', relay_message: 'Relayed message',
  assist_suggestion: 'Suggestion', ai_suggestion: 'Suggestion', lead_alert: 'Lead alert', whatsapp_lead_alert: 'Lead alert',
  chat_message: 'Chat message', wa_service: 'WhatsApp message', send_whatsapp_service: 'WhatsApp message',
  wa_template: 'WhatsApp message', send_whatsapp_template: 'WhatsApp message', autopilot_session: 'Autopilot session',
  photo_read: 'Photo read', stt_minute: 'Voice minute', ai_call: 'Assistant reply',
};
/** Plug Track rewards. A row here moves no credit; the credit itself has a row of its own. */
const REWARD_EVENTS: Record<string, string> = {
  reward_granted: 'on its way', reward_vested: 'ready', reward_used: 'used', reward_expired: 'ended',
  reward_clawed_back: 'taken back', reward_debt: 'already used when taken back, nothing to pay',
};
const REWARD_NAMES: Record<string, string> = { starter_discount: 'Plan discount', starter_plan: 'Free plan month' };
const featureName = (key: string | null): string => (key ? (FEATURES[key] ?? '') : '');

export function rowTitle(row: UsageRow): string {
  const feature = featureName(row.feature_key);
  const reward = REWARD_EVENTS[row.kind];
  if (reward) return `${REWARD_NAMES[row.feature_key ?? ''] ?? 'Reward credit'} ${reward}${row.value_minor ? ` (${money(row.value_minor)})` : ''}`;
  switch (row.kind) {
    case 'plan_started': return 'Plan started';
    case 'plan_renewed': return 'Plan renewed';
    case 'plan_expired': return 'Plan ended';
    case 'credits_bought': return 'Credits bought';
    case 'credits_earned': return 'Credits earned';
    case 'credits_spent': return feature ? `Credits spent: ${feature.toLowerCase()}` : 'Credits spent';
    case 'allowance_used': return feature ? `${feature} from your plan` : 'Used from your plan';
    default: return 'Balance adjusted';
  }
}

export interface Meter {
  label: string;
  used: number;
  /** null when the plan has no practical limit. */
  limit: number | null;
}

/** Autopilot is left out: it is not offered. */
export function meters(mode: UsageMode, plan: UsageSummary['plan']): Meter[] {
  const wanted: [string, string, string][] = mode === 'vendor'
    ? [['Lead alerts', 'leadAlerts', 'leadAlertsPerMonth'], ['Chat messages', 'chatMessages', 'chatMessages']]
    : [['Requests', 'requests', 'requestsPerMonth'], ['Relayed messages', 'relayedMessages', 'relayedMessages'], ['Suggestions', 'aiSuggestions', 'aiSuggestions']];
  return wanted.map(([label, used, limit]) => {
    const cap = Number(plan.limits[limit] ?? 0) + (limit === 'leadAlertsPerMonth' ? plan.bonusLeadAlerts : 0);
    return { label, used: plan.usage[used] ?? 0, limit: cap >= 10_000 ? null : cap };
  });
}

export const meterState = (m: Meter): 'ok' | 'near' | 'full' =>
  m.limit === null || m.limit === 0 ? 'ok' : m.used >= m.limit ? 'full' : m.used >= m.limit * 0.8 ? 'near' : 'ok';

const cell = (value: string): string => {
  // A leading = + - @ would be run as a formula by a spreadsheet.
  const safe = /^[=+\-@]/.test(value) && !/^-?[₦\d]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
};

export function toCsv(rows: UsageRow[]): string {
  const lines = rows.map((r) => [
    lagosTime(r.occurred_at), rowTitle(r), r.quantity === null ? '' : String(r.quantity),
    r.credits === 0 ? '' : money(r.credits), r.balance_after === null ? '' : money(r.balance_after),
  ].map(cell).join(','));
  return ['"When (Lagos)","What","Count","Credit","Balance after"', ...lines].join('\r\n');
}

export interface Query {
  mode: UsageMode;
  preset: Preset;
  from?: string;
  to?: string;
  kind: string;
  feature: string;
}

const client = (): SupabaseClient | null => authClient() as unknown as SupabaseClient | null;
const range = (q: Query) => ({ p_mode: q.mode, p_preset: q.preset, p_from: q.from ?? null, p_to: q.to ?? null });

export async function fetchSummary(q: Query): Promise<UsageSummary | null> {
  const { data } = (await client()?.rpc('get_usage_summary', range(q))) ?? { data: null };
  const parsed = summarySchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

export async function fetchHistory(q: Query, after?: UsageRow, limit = 30): Promise<z.infer<typeof historySchema> | null> {
  const { data } = (await client()?.rpc('get_usage_history', {
    ...range(q),
    p_kind: q.kind || null,
    p_feature: q.feature || null,
    p_cursor_at: after?.occurred_at ?? null,
    p_cursor_id: after?.id ?? null,
    p_limit: limit,
  })) ?? { data: null };
  const parsed = historySchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}
