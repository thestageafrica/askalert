import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

const costSchema = z.object({
  units: z.number().int().positive(),
  extra_cost_minor: z.number().int().nonnegative(),
  affordable: z.boolean(),
  photos_left: z.number().int().nonnegative().nullish(),
});
export type MediaCost = z.infer<typeof costSchema>;

/** What one photo would use, from the server. Null when it cannot say: the server still decides when the photo is sent. */
export async function loadMediaCost(mode: 'buyer' | 'vendor'): Promise<MediaCost | null> {
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return null;
  const { data, error } = await client.rpc('my_chat_media_cost', { p_mode: mode });
  const parsed = costSchema.safeParse(data);
  return error || !parsed.success ? null : parsed.data;
}

const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });

export function mediaCostLine(cost: MediaCost, photos: number): string {
  if (!cost.affordable) return `A photo uses ${cost.units} of your messages and you do not have enough left.`;
  const uses = `This uses ${cost.units * photos} of your messages.`;
  if (cost.extra_cost_minor === 0) return uses;
  return `${uses} You are past your allowance, so ${photos === 1 ? 'it costs' : 'the first costs'} ${naira.format(cost.extra_cost_minor / 100)} from your credit.`;
}
