/** The credit packs a mode is offered. Prices and credits come from the server; the browser names a pack only. */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';

const packsSchema = z.object({
  on: z.boolean(),
  vat_added: z.boolean(),
  packs: z.array(z.object({
    id: z.string(),
    label: z.string(),
    price_minor: z.number().int().positive(),
    credits_minor: z.number().int().positive(),
    bonus_minor: z.number().int().nonnegative(),
    popular: z.boolean(),
  })),
});
export type CreditPacks = z.infer<typeof packsSchema>;
export type CreditPack = CreditPacks['packs'][number];

export const NO_PACKS: CreditPacks = { on: false, vat_added: false, packs: [] };

export function parsePacks(value: unknown): CreditPacks {
  const parsed = packsSchema.safeParse(value);
  return parsed.success ? parsed.data : NO_PACKS;
}

/** The ₦1,000 pack is chosen to begin with; failing that the popular one, then the first. */
export const startingPack = (packs: CreditPack[]): string | null =>
  (packs.find((p) => p.price_minor === 100_000) ?? packs.find((p) => p.popular) ?? packs[0])?.id ?? null;

export async function fetchPacks(mode: 'buyer' | 'vendor'): Promise<CreditPacks> {
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return NO_PACKS;
  const { data } = await client.rpc('my_credit_packs', { p_mode: mode });
  return parsePacks(data);
}
