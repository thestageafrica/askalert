/** The plan catalogue as the database keeps it, and what the "Pricing and plans" page sends back. */
import { z } from 'zod';

export const catalogSchema = z.object({
  plans: z.array(z.object({
    id: z.string(),
    mode: z.enum(['buyer', 'vendor']),
    name: z.string(),
    description: z.string().nullable(),
    badge: z.string().nullable(),
    sort_order: z.number().int(),
    ladder_rank: z.number().int(),
    bullets: z.array(z.string()),
    active: z.boolean(),
    version: z.number().int(),
    price_minor: z.number().int(),
    limits: z.record(z.unknown()),
  })),
  discounts: z.array(z.object({ months: z.number().int(), pct: z.number() })),
  settings: z.array(z.object({ key: z.string(), value: z.number().int(), min: z.number().int(), max: z.number().int() })),
});
export type PlanCatalog = z.infer<typeof catalogSchema>;
export type CatalogPlan = PlanCatalog['plans'][number];
type Mode = CatalogPlan['mode'];

export const PLAN_SETTINGS: Record<string, { name: string; help: string }> = {
  renew_window_days: { name: 'Renew link: days before the end', help: 'The Renew link shows this many days before a plan ends.' },
  grace_days: { name: 'Grace days after the end', help: '0 means the plan stops on its end date.' },
  rollover: { name: 'Carry unused allowance into the next month', help: '1 is on, 0 is off. Only inside a longer term.' },
  low_credit_requests: { name: 'Low credit notice: requests left', help: 'People are told when their credit covers fewer than this many requests.' },
  refund_window_hours: { name: 'Plan refund: hours after purchase', help: 'Outside this window only a goodwill refund is possible.' },
  refund_only_unused: { name: 'Plan refund: only while nothing was used', help: '1 is on, 0 is off. A request, lead or chat message counts as used.' },
  refund_not_upgrades: { name: 'Plan refund: not for an upgrade', help: '1 is on, 0 is off.' },
  refund_return_fee: { name: 'Return processing fee on refunds', help: '1 is on, 0 is off. When on, AskAlert pays the provider’s charge. Applies to new payments.' },
};

type LimitField = { key: string; label: string; type: 'number' | 'switch' };
/** The same for both sides. A number left empty follows Usage costs and limits. */
const MEDIA: readonly LimitField[] = [
  { key: 'voiceNotes', label: 'Voice notes from WhatsApp', type: 'switch' },
  { key: 'photosPerMonth', label: 'Chat photos each month (empty: within the messages)', type: 'number' },
  { key: 'textWeight', label: 'A text counts as this many messages', type: 'number' },
  { key: 'photoWeight', label: 'A photo counts as this many messages', type: 'number' },
  { key: 'voiceWeight', label: 'A voice note counts as this many messages', type: 'number' },
];
const LIMITS: Record<Mode, readonly LimitField[]> = {
  buyer: [
    { key: 'requestsPerMonth', label: 'Requests each month', type: 'number' },
    { key: 'vendorsPerRequest', label: 'Vendors asked for each request', type: 'number' },
    { key: 'relayedMessages', label: 'Chat messages each month', type: 'number' },
    { key: 'aiSuggestions', label: 'AI suggestions each month', type: 'number' },
    { key: 'whatsappEnabled', label: 'WhatsApp chat', type: 'switch' },
    { key: 'bookingFeeWaived', label: 'No booking fee', type: 'switch' },
    ...MEDIA,
  ],
  vendor: [
    { key: 'leadAlertsPerMonth', label: 'Leads each month', type: 'number' },
    { key: 'chatMessages', label: 'Chat messages each month', type: 'number' },
    { key: 'maxServiceAreas', label: 'Service areas', type: 'number' },
    { key: 'maxStates', label: 'States', type: 'number' },
    { key: 'allowStatewide', label: 'Statewide cover', type: 'switch' },
    { key: 'whatsappEnabled', label: 'WhatsApp chat', type: 'switch' },
    ...MEDIA,
  ],
};
export const limitFields = (mode: Mode) => LIMITS[mode];

export type PlanForm = {
  mode: Mode; name: string; description: string; badge: string; sort: string; rank: string; bullets: string; active: boolean; price: string;
  limits: Record<string, string | boolean>;
};

export function planForm(plan: CatalogPlan): PlanForm {
  return {
    mode: plan.mode, name: plan.name, description: plan.description ?? '', badge: plan.badge ?? '', sort: String(plan.sort_order), rank: String(plan.ladder_rank),
    bullets: plan.bullets.join('\n'), active: plan.active, price: String(plan.price_minor / 100),
    limits: Object.fromEntries(LIMITS[plan.mode].map(({ key, type }) => {
      const value = plan.limits[key];
      return [key, type === 'switch' ? value === true : typeof value === 'number' ? String(value) : ''];
    })),
  };
}
export const emptyPlanForm = (mode: Mode): PlanForm => ({
  mode, name: '', description: '', badge: '', sort: '50', rank: '2', bullets: '', active: false, price: '',
  limits: Object.fromEntries(LIMITS[mode].map(({ key, type }) => [key, type === 'switch' ? false : ''])),
});

const whole = (text: string): number | null => (/^\d{1,7}$/.test(text.replaceAll(',', '').trim()) ? Number(text.replaceAll(',', '').trim()) : null);

/** Name, wording and order. Null when a number is not a whole number or the name is missing. */
export function planDetails(form: PlanForm) {
  const sort = whole(form.sort);
  const rank = whole(form.rank);
  const bullets = form.bullets.split('\n').map((line) => line.trim()).filter(Boolean);
  if (!form.name.trim() || sort === null || rank === null || bullets.length > 12 || bullets.some((line) => line.length > 100)) return null;
  return { mode: form.mode, name: form.name.trim(), description: form.description.trim(), badge: form.badge.trim(), sort_order: sort, ladder_rank: rank, bullets, active: form.active };
}

/** Price in kobo and the allowances. A number left empty is not sent, so the saved figure stays. */
export function planFigures(form: PlanForm): { price_minor: number; limits: Record<string, number | boolean> } | null {
  const naira = whole(form.price);
  if (naira === null) return null;
  const limits: Record<string, number | boolean> = {};
  for (const { key } of LIMITS[form.mode]) {
    const value = form.limits[key];
    if (typeof value === 'boolean') limits[key] = value;
    else if (value?.trim()) {
      const n = whole(value);
      if (n === null) return null;
      limits[key] = n;
    }
  }
  return { price_minor: naira * 100, limits };
}

const ERRORS: readonly [string, string][] = [
  ['permission_denied', 'Only a super admin can change this.'],
  ['reason_required', 'Write a reason of at least 10 characters.'],
  ['version_conflict', 'This plan changed since you opened it. Reload the page and try again.'],
  ['plan_exists', 'A plan with this name already exists.'],
  ['out_of_bounds', 'A figure is outside its limits. A free plan has no price and stays offered; a paid one is ₦100 to ₦1,000,000 with a ladder place of 1 to 100.'],
  ['no_paid_plan', 'This person has no paid plan now.'],
  ['days_invalid', 'Enter 1 to 365 days.'],
  ['amount_invalid', 'Enter a whole naira amount.'],
  ['insufficient_credits', 'The credit cannot go below zero.'],
  ['vendor_not_active', 'This person has no active vendor account.'],
];
export const planProblem = (message: string) => ERRORS.find(([code]) => message.includes(code))?.[1] ?? 'Not saved. Try again.';

export const planVersionsSchema = z.array(z.object({
  plan_id: z.string(), name: z.string(), mode: z.enum(['buyer', 'vendor']), version: z.number().int(), current: z.boolean(),
  // Null: replaced before prices were kept with versions, so restoring it changes only the allowances.
  price_minor: z.number().int().nullable(), limits: z.record(z.unknown()), note: z.string(), at: z.string(),
}));
export type PlanVersion = z.infer<typeof planVersionsSchema>[number];

export const offeredPlansSchema = z.array(z.object({ slug: z.string(), name: z.string(), audience: z.string() }));

export const userPlanSchema = z.object({
  balance_minor: z.number().int(),
  rows: z.array(z.object({
    id: z.string(), plan: z.string(), free: z.boolean(), status: z.string(), bought_at: z.string(), starts_at: z.string(), ends_at: z.string().nullable(),
    term_months: z.number().int().nullable(), price_paid_minor: z.number().int().nullable(), payment_id: z.string().nullable(), ended_reason: z.string().nullable(), ended_by: z.string().nullable(),
  })),
});
export type UserPlan = z.infer<typeof userPlanSchema>;

export const PLAN_STATUS: Record<string, string> = { active: 'Active', expired: 'Ended', cancelled: 'Replaced or cancelled', upgraded: 'Upgraded', ended_by_staff: 'Ended by staff', refunded: 'Refunded', scheduled: 'Starts later' };

export const planSummarySchema = z.object({
  active: z.array(z.object({ plan: z.string(), mode: z.string(), count: z.number().int() })),
  ending_7_days: z.number().int(), renewals_waiting: z.number().int(), ended_30_days: z.number().int(), upgraded_30_days: z.number().int(), used_up_this_month: z.number().int(), no_price: z.number().int(),
});
export type PlanSummary = z.infer<typeof planSummarySchema>;
