/** Ivy Club pictures: a private bucket, opened with links that expire. The server decides who may see each one. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import { compressChatImage } from './chat-media';
import { clubCall } from './club';

const BUCKET = 'club-media';
const LINK_SECONDS = 3600;
const links = new Map<string, { url: string; until: number }>();
const waiting = new Map<string, Promise<string | null>>();

const store = () => (authClient() as unknown as SupabaseClient | null)?.storage.from(BUCKET) ?? null;

/** A link that works for an hour, kept in memory so a list does not ask again for each picture. */
export function clubImageUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return Promise.resolve(null);
  const known = links.get(path);
  if (known && known.until > Date.now()) return Promise.resolve(known.url);
  const asked = waiting.get(path);
  if (asked) return asked;
  const ask = (async () => {
    const res = await store()?.createSignedUrl(path, LINK_SECONDS);
    waiting.delete(path);
    if (!res || res.error) return null;
    links.set(path, { url: res.data.signedUrl, until: Date.now() + (LINK_SECONDS - 300) * 1000 });
    return res.data.signedUrl;
  })();
  waiting.set(path, ask);
  return ask;
}

/** Draws the picture again (no location data), uploads it and hands it over to be checked. */
export async function addClubImage(kind: 'request' | 'review' | 'claim', owner: string, file: File): Promise<string | null> {
  const small = await compressChatImage(file, 0, 'club_image_mb');
  if (!small.ok) return small.error;
  const start = await clubCall('club_image_start', { p_kind: kind, p_owner: owner, p_content_type: small.mime });
  if (start.error) return start.error;
  const { image_id: id, path } = start.data as { image_id: string; path: string };
  const up = await store()?.upload(path, small.blob, { contentType: small.mime, upsert: false });
  if (!up || up.error) return 'The picture did not arrive. Please try again.';
  const done = await clubCall('club_image_submit', { p_image: id });
  if (done.error) return done.error;
  return (done.data as { ok?: boolean }).ok === false ? 'That picture is too large.' : null;
}

/** Sends each picture in turn. Returns what went wrong, once, and how many did not go. */
export async function addClubImages(kind: 'request' | 'review' | 'claim', owner: string, files: readonly File[]): Promise<string | null> {
  let failed = 0;
  let first: string | null = null;
  for (const file of files) {
    const problem = await addClubImage(kind, owner, file);
    if (problem) {
      failed += 1;
      first ??= problem;
    }
  }
  return failed ? `${failed} of ${files.length} pictures did not send. ${first}` : null;
}
