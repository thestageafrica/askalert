import { z } from 'zod';
import { webBrowserClient, webSupabaseEnabled } from '../supabase-browser';

type Rpc = { rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };
const idsSchema = z.array(z.string().uuid());

/** Null when it could not be read: the number on screen then stays as it was. */
export async function requestNews(client = webBrowserClient() as unknown as Rpc | null): Promise<string[] | null> {
  if (!client || !webSupabaseEnabled()) return null;
  const { data, error } = await client.rpc('my_request_news');
  const parsed = idsSchema.safeParse(data);
  return error || !parsed.success ? null : parsed.data;
}

/** Opening a request reads its notices. True when the server did it. */
export async function readRequestNews(requestId: string, client = webBrowserClient() as unknown as Rpc | null): Promise<boolean> {
  if (!client || !webSupabaseEnabled() || !z.string().uuid().safeParse(requestId).success) return false;
  return !(await client.rpc('my_request_opened', { p_request_id: requestId })).error;
}
