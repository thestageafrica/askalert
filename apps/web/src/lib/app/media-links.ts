/** Links to files in private buckets. The server decides who may open each one; a link works for an hour, or ten minutes for a request photo. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';

const LINK_SECONDS = 3600;
/** Photos sent with a request show homes, so their links end sooner. */
const SHORT: Readonly<Record<string, number>> = { 'message-media': 600 };
const links = new Map<string, { url: string; until: number }>();
const waiting = new Map<string, Promise<string | null>>();

type Bucket = {
  upload: (path: string, file: Blob, options: { contentType: string; upsert: boolean }) => Promise<{ error: unknown }>;
  createSignedUrl: (path: string, seconds: number) => Promise<{ data: { signedUrl: string }; error: null } | { data: null; error: unknown }>;
};
export const bucketStore = (bucket: string): Bucket | null => (authClient() as unknown as SupabaseClient | null)?.storage.from(bucket) ?? null;

/** Kept in memory, so a list does not ask again for each picture. */
export function privateFileUrl(bucket: string, path: string | null | undefined): Promise<string | null> {
  if (!path) return Promise.resolve(null);
  const key = `${bucket}:${path}`;
  const known = links.get(key);
  if (known && known.until > Date.now()) return Promise.resolve(known.url);
  const asked = waiting.get(key);
  if (asked) return asked;
  const seconds = SHORT[bucket] ?? LINK_SECONDS;
  const ask = (async () => {
    const res = await bucketStore(bucket)?.createSignedUrl(path, seconds);
    waiting.delete(key);
    if (!res?.data) return null;
    links.set(key, { url: res.data.signedUrl, until: Date.now() + (seconds * 0.9) * 1000 });
    return res.data.signedUrl;
  })();
  waiting.set(key, ask);
  return ask;
}
