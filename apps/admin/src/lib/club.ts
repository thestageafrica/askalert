import { z } from 'zod';

export const overviewSchema = z.object({
  headline: z.string(),
  intro: z.string(),
  join_fee_minor: z.number().int(),
  members: z.number().int(),
  testers: z.number().int(),
  export_interest: z.array(z.object({ role: z.string(), category: z.string(), state: z.string(), people: z.number().int() })),
});
export type ClubOverview = z.infer<typeof overviewSchema>;

export const batchesSchema = z.object({
  money: z.boolean(),
  suppliers: z.array(z.object({ id: z.string(), name: z.string() })),
  products: z.array(z.object({ id: z.string(), name: z.string() })),
  batches: z.array(z.object({
    id: z.string(),
    product_name: z.string(),
    state: z.string(),
    target_units: z.number(),
    price: z.object({ unit_total_minor: z.number() }).optional(),
  })),
});
export type ClubBatches = z.infer<typeof batchesSchema>;

/** Whole naira typed by a person, as kobo. Null when it is not a whole number. */
export function nairaToKobo(text: string): number | null {
  const n = Number(text.replaceAll(',', '').trim());
  return text.trim() !== '' && Number.isInteger(n) && n >= 0 ? n * 100 : null;
}

/** Dollars with up to two decimals, as cents. */
export function dollarsToCents(text: string): number | null {
  return /^\d{1,7}(\.\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text) * 100) : null;
}

export const MILESTONE_STEPS = ['ordered', 'warehouse', 'consolidated', 'shipped', 'customs', 'arrived_hub', 'ready_for_pickup'] as const;
