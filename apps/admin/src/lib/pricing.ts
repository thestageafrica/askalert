import { z } from 'zod';
import { formatNairaFromKobo } from './format-naira';

export const pricingSchema = z.object({
  fields: z.array(z.object({
    key: z.string(),
    value: z.number().int(),
    min: z.number().int(),
    max: z.number().int(),
    changed_by: z.string().nullable(),
    changed_at: z.string().nullable(),
  })),
  history: z.array(z.object({
    id: z.number(),
    key: z.string(),
    old: z.string().nullable(),
    new: z.string(),
    reason: z.string(),
    by: z.string().nullable(),
    at: z.string(),
  })),
});
export type Pricing = z.infer<typeof pricingSchema>;
export type PriceField = Pricing['fields'][number];

export const groupsSchema = z.array(z.object({ slug: z.string(), name: z.string(), group: z.string(), changed_by: z.string().nullable(), changed_at: z.string().nullable() }));
export type PriceGroups = z.infer<typeof groupsSchema>;

export const GROUP_NAMES: Record<string, string> = { everyday: 'Everyday services', home_trades: 'Home trades', larger_jobs: 'Larger jobs' };

export const PRICE_NAMES: Record<string, string> = {
  buyer_free_requests: 'Buyer Free: requests each month',
  buyer_starter_requests: 'Buyer Starter: requests each month',
  buyer_extra_request: 'Extra buyer request after the allowance',
  lead_everyday: 'Vendor lead: everyday services',
  lead_home_trades: 'Vendor lead: home trades',
  lead_larger_jobs: 'Vendor lead: larger jobs',
  welcome_credit: 'Welcome credit for a new vendor',
};

export const isCount = (key: string) => key.endsWith('_requests');

/** How a stored value reads: a count, or naira. */
export const showPrice = (key: string, value: number) => (isCount(key) ? String(value) : formatNairaFromKobo(value));

/** What the person typed (naira, or a count) as the stored value. Null when it is not a whole number. */
export function typedValue(key: string, text: string): number | null {
  const t = text.replaceAll(',', '').trim();
  if (!/^\d{1,7}$/.test(t)) return null;
  return isCount(key) ? Number(t) : Number(t) * 100;
}

export function historyValue(key: string, raw: string): string {
  if (key.startsWith('category:')) return GROUP_NAMES[raw] ?? raw;
  return showPrice(key, Number(raw));
}

export const historyName = (key: string) => (key.startsWith('category:') ? `Category ${key.slice(9)}` : PRICE_NAMES[key] ?? key);
