/** The "Plans and credits" screen: what my_plan_hub returns, and the date and price arithmetic the screen shows. */
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';

const when = z.string().nullable();
const limits = z.record(z.string(), z.unknown());

export const hubPlanSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  badge: z.string(),
  bullets: z.array(z.string()),
  rank: z.number().int(),
  free: z.boolean(),
  price_minor: z.number().int(),
  limits,
});
export const planDiscountSchema = z.object({ months: z.number().int(), pct: z.number().int() });
export type PlanDiscount = z.infer<typeof planDiscountSchema>;

export const planHubSchema = z.object({
  mode: z.enum(['buyer', 'vendor']),
  current: z.object({
    plan_id: z.string(),
    name: z.string(),
    rank: z.number().int(),
    free: z.boolean(),
    purchased_at: when,
    starts_at: when,
    ends_at: when,
    term_months: z.number().int().nullable(),
    in_grace: z.boolean().nullable(),
    paid_until: when,
  }),
  waiting: z.array(z.object({ name: z.string(), starts_at: z.string(), ends_at: z.string() })),
  ended: z.object({ plan_id: z.string(), name: z.string(), ended_at: z.string() }).nullable(),
  next_reset_at: z.string(),
  renew_window_days: z.number().int(),
  usage: z.record(z.string(), z.number()),
  limits,
  bonus_lead_alerts: z.number().int().nullable(),
  balance_minor: z.number().int(),
  plans: z.array(hubPlanSchema),
  discounts: z.array(planDiscountSchema),
  history: z.array(
    z.object({
      id: z.string().nullable(),
      date: z.string(),
      item: z.string().nullable(),
      status: z.string(),
      receipt_number: z.string().nullable(),
      amount_minor: z.number().int().nullable(),
    }),
  ),
});
export type PlanHub = z.infer<typeof planHubSchema>;
export type HubPlan = PlanHub['plans'][number];

const quoteSchema = z.object({
  kind: z.enum(['new', 'upgrade', 'extend', 'change']),
  months: z.number().int(),
  list_minor: z.number().int(),
  discount_minor: z.number().int(),
  credit_minor: z.number().int(),
  /** Money off from a Plug Track reward. */
  reward_discount_minor: z.number().int().default(0),
  /** Days added when the old plan was worth more than the new one costs. */
  extra_days: z.number().int().default(0),
  vat_minor: z.number().int(),
  vat_inclusive: z.boolean(),
  total_minor: z.number().int(),
  payable_minor: z.number().int(),
  starts_at: z.string(),
  ends_at: z.string(),
  /** When a plan is refunded, from the same settings the refund check reads. */
  refund_rules: z.array(z.string()).default([]),
});
export type PlanQuote = z.infer<typeof quoteSchema>;

type Rpc = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };
const rpc = (client: AskAlertSupabase) => client as unknown as Rpc;

export async function loadPlanHub(client: AskAlertSupabase, mode: 'buyer' | 'vendor'): Promise<PlanHub | null> {
  const { data, error } = await rpc(client).rpc('my_plan_hub', { p_mode: mode });
  const parsed = planHubSchema.safeParse(data);
  return error || !parsed.success ? null : parsed.data;
}

export async function loadPlanQuote(client: AskAlertSupabase, planId: string, months: number): Promise<PlanQuote | null> {
  const { data, error } = await rpc(client).rpc('my_plan_quote', { p_plan_id: planId, p_months: months });
  const parsed = quoteSchema.safeParse(data);
  return error || !parsed.success ? null : parsed.data;
}

/** Applies an upgrade that the unused days pay for in full. */
export async function applyCoveredUpgrade(client: AskAlertSupabase, planId: string, months: number): Promise<boolean> {
  const { error } = await rpc(client).rpc('buyer_apply_covered_upgrade', { p_plan_id: planId, p_months: months });
  return !error;
}

/** The two original plans keep their own payment purpose; any plan added later is bought as 'plan'. */
export function planPurpose(planId: string): 'buyer_starter' | 'vendor_pro' | 'plan' {
  if (planId === 'plan_buyer_starter') return 'buyer_starter';
  return planId === 'plan_vendor_pro' ? 'vendor_pro' : 'plan';
}

const LAGOS = 'Africa/Lagos';

export function lagosDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: LAGOS });
}

/** The calendar day in Lagos (UTC+1 all year), as a day number. */
function lagosDay(at: Date): number {
  return Math.floor((at.getTime() + 3_600_000) / 86_400_000);
}

/** Calendar days from today to the end date, counted in Lagos. Negative once it has passed. */
export function daysToEnd(endsAt: string, now = new Date()): number {
  return lagosDay(new Date(endsAt)) - lagosDay(now);
}

/** How much of the term has gone, 0 to 100. */
export function termProgress(startsAt: string, endsAt: string, now = new Date()): number {
  const from = Date.parse(startsAt);
  const span = Date.parse(endsAt) - from;
  return span > 0 ? Math.min(100, Math.max(0, Math.round(((now.getTime() - from) * 100) / span))) : 100;
}

export function countdownLabel(endsAt: string | null, now = new Date()): string {
  if (!endsAt) return 'No end date set';
  const days = daysToEnd(endsAt, now);
  if (days < 0) return 'Ended';
  if (days === 0) return 'Ends today';
  return days === 1 ? '1 day left' : `${days} days left`;
}

/** Renew is offered inside the window before the end, and after it. */
export function canRenew(hub: Pick<PlanHub, 'current' | 'ended' | 'renew_window_days' | 'waiting'>, now = new Date()): boolean {
  if (hub.current.free) return hub.ended !== null;
  if (hub.waiting.length > 0 || !hub.current.ends_at) return false;
  return daysToEnd(hub.current.ends_at, now) <= hub.renew_window_days;
}

export function statusBadge(hub: Pick<PlanHub, 'current' | 'ended'>): 'Active' | 'Grace period' | 'Free' | 'Ended' {
  if (hub.current.free) return hub.ended ? 'Ended' : 'Free';
  return hub.current.in_grace ? 'Grace period' : 'Active';
}

/** The price of a term before any upgrade credit, rounded to whole naira the way the database does it. */
export function termPrice(monthlyMinor: number, months: number, pct: number): number {
  return Math.round((monthlyMinor * months * (100 - pct)) / 10_000) * 100;
}

const MEDIA_ROWS: [key: string, label: string][] = [
  ['photosPerMonth', 'Chat photos each month'],
  ['voiceNotes', 'Voice notes on WhatsApp'],
];
const ROWS: Record<'buyer' | 'vendor', [key: string, label: string][]> = {
  buyer: [
    ['requestsPerMonth', 'Requests each month'],
    ['vendorsPerRequest', 'Vendors asked per request'],
    ['relayedMessages', 'Chat messages'],
    ...MEDIA_ROWS,
    ['whatsappEnabled', 'Chat with vendors on WhatsApp'],
    ['bookingFeeWaived', 'Booking fee waived'],
  ],
  vendor: [
    ['leadAlertsPerMonth', 'Lead alerts each month'],
    ['chatMessages', 'Chat messages'],
    ...MEDIA_ROWS,
    ['whatsappEnabled', 'WhatsApp alerts'],
    ['maxServiceAreas', 'Service areas'],
    ['maxStates', 'States covered'],
  ],
};

export function featureValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value !== 'number') return '—';
  return value >= 100_000 ? 'Unlimited' : String(value);
}

export function featureRows(mode: 'buyer' | 'vendor', plan: Pick<HubPlan, 'limits'>): { label: string; value: string }[] {
  return ROWS[mode].map(([key, label]) => ({
    label,
    value: key === 'photosPerMonth' && plan.limits[key] === undefined ? 'Within your messages' : featureValue(plan.limits[key]),
  }));
}

/** The allowance meters on the current plan card. */
export function allowanceMeters(hub: Pick<PlanHub, 'mode' | 'usage' | 'limits' | 'bonus_lead_alerts'>): { label: string; used: number; limit: number }[] {
  const meter = (label: string, usageKey: string, limitKey: string, bonus = 0) => {
    const limit = hub.limits[limitKey];
    return typeof limit === 'number' ? [{ label, used: hub.usage[usageKey] ?? 0, limit: limit + bonus }] : [];
  };
  return hub.mode === 'vendor'
    ? [
        ...meter('Lead alerts', 'leadAlerts', 'leadAlertsPerMonth', hub.bonus_lead_alerts ?? 0),
        ...meter('Chat messages', 'chatMessages', 'chatMessages'),
      ]
    : [...meter('Requests', 'requests', 'requestsPerMonth'), ...meter('Chat messages', 'relayedMessages', 'relayedMessages')];
}
