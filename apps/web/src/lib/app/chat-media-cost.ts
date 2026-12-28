import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

const oneSchema = z.object({
  units: z.number().int().positive(),
  extra_cost_minor: z.number().int().nonnegative(),
  affordable: z.boolean(),
});
const costSchema = oneSchema.extend({ photos_left: z.number().int().nonnegative().nullish(), text: oneSchema.nullish() });
/** What the next photo uses, and under `text` what the next text uses. */
export type ChatCosts = z.infer<typeof costSchema>;

/** What the next message would use, from the server. Null when it cannot say: the server still decides when the photo is sent. */
export async function loadChatCost(mode: 'buyer' | 'vendor'): Promise<ChatCosts | null> {
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return null;
  const { data, error } = await client.rpc('my_chat_media_cost', { p_mode: mode });
  const parsed = costSchema.safeParse(data);
  return error || !parsed.success ? null : parsed.data;
}
