/**
 * Visit photo link (Prompt 137). Returns a short-lived link to one photo of who is coming.
 *
 * The bucket has no read policy, so this is the only way to see a photo. Who may see it is
 * decided by the database function visit_photo_view, called with the caller's own token.
 *
 * Auth note: `verify_jwt = false` in `supabase/config.toml` (ES256 tokens are rejected by the
 * legacy gateway check); the token is verified here.
 *
 * Never log names, file paths or links here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { jsonCors, preflight } from '../_shared/cors.ts';

const LINK_SECONDS = 300;
const BUCKET = 'visit-photos';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ error: 'method_not_allowed' }, 405, req);

  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim();
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim();
  if (!url || !serviceKey || !anonKey) return jsonCors({ error: 'not_configured' }, 500, req);

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return jsonCors({ error: 'not_signed_in' }, 401, req);

  const body = (await req.json().catch(() => null)) as { check_id?: unknown } | null;
  const checkId = typeof body?.check_id === 'string' ? body.check_id : '';
  if (!UUID.test(checkId)) return jsonCors({ error: 'invalid_request' }, 400, req);

  const asCaller = createClient(url, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data, error } = await asCaller.rpc('visit_photo_view', { p_check_id: checkId });
  const path = (data as { path?: unknown } | null)?.path;
  if (error || typeof path !== 'string') return jsonCors({ error: 'not_authorised' }, 403, req);

  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  const signed = await service.storage.from(BUCKET).createSignedUrl(path, LINK_SECONDS);
  if (signed.error || !signed.data?.signedUrl) {
    console.log(JSON.stringify({ event: 'visit_photo_link_failed', check_id: checkId }));
    return jsonCors({ error: 'not_available' }, 404, req);
  }
  return jsonCors({ url: signed.data.signedUrl, expires_in: LINK_SECONDS }, 200, req);
});
