/** Ivy Club pictures in the admin site: private links that expire, and uploads that report how far they are. */
import { adminRpc } from './admin-rpc';
import { adminBrowserClient, adminSupabaseEnv } from './supabase-browser';
import { clubError } from './club';

const links = new Map<string, { url: string; until: number }>();
export async function clubImageUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const known = links.get(path);
  if (known && known.until > Date.now()) return known.url;
  const client = adminBrowserClient();
  const res = await client?.storage.from('club-media').createSignedUrl(path, 3600);
  if (!res || res.error) return null;
  links.set(path, { url: res.data.signedUrl, until: Date.now() + 3_300_000 });
  return res.data.signedUrl;
}

const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const IMAGE_TYPES = TYPES.join(',');

/** Uploads one picture and hands it to the scanner. Returns the problem, or null. */
export async function uploadClubImage(kind: 'product' | 'batch' | 'prize' | 'prize_proof', owner: string, file: File, onProgress: (percent: number) => void): Promise<string | null> {
  const client = adminBrowserClient();
  const { NEXT_PUBLIC_SUPABASE_URL: baseUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey } = adminSupabaseEnv();
  if (!client || !baseUrl || !anonKey) return 'Sign in required.';
  if (!TYPES.includes(file.type)) return clubError('photo_type');
  const start = await adminRpc<{ image_id: string; path: string }>(client, 'club_image_start', { p_kind: kind, p_owner: owner, p_content_type: file.type });
  if (start.error || !start.data) return clubError(start.error?.message ?? '');
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return 'Sign in required.';
  const path = start.data.path;
  // A plain request, because the client library cannot report progress.
  const sent = await new Promise<boolean>((resolve) => {
    const call = new XMLHttpRequest();
    call.open('POST', `${baseUrl.replace(/\/$/, '')}/storage/v1/object/club-media/${path}`);
    call.setRequestHeader('authorization', `Bearer ${token}`);
    call.setRequestHeader('apikey', anonKey);
    call.setRequestHeader('content-type', file.type);
    call.upload.onprogress = (event) => event.lengthComputable && onProgress(Math.round((event.loaded / event.total) * 100));
    call.onload = () => resolve(call.status >= 200 && call.status < 300);
    call.onerror = () => resolve(false);
    call.send(file);
  });
  if (!sent) return 'The picture did not arrive. It may be too large.';
  const done = await adminRpc<{ ok: boolean }>(client, 'club_image_submit', { p_image: start.data.image_id });
  if (done.error) return clubError(done.error.message);
  return done.data?.ok === false ? 'That picture is too large.' : null;
}
