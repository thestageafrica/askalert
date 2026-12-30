/**
 * Google Places for vendor sign-up and for staff. The key is the secret GOOGLE_PLACES_KEY and never leaves this function.
 * Never log a body, a search, a place, an answer, the key or an error text.
 *
 * Auth note: `verify_jwt = false` in `supabase/config.toml` (ES256 tokens are rejected by the legacy gateway check); the token is verified here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { verifyUser } from '../_shared/auth.ts';
import { jsonCors, preflight } from '../_shared/cors.ts';
import { handlePlaces } from '../_shared/places.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ ok: false, code: 'method_not_allowed' }, 405, req);
  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim();
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim();
  if (!url || !serviceKey || !anonKey) return jsonCors({ ok: false, code: 'server_misconfigured' }, 500, req);
  const caller = await verifyUser(req);
  if (!caller.ok) return caller.response;
  const auth = { persistSession: false, autoRefreshToken: false };
  const service = createClient(url, serviceKey, { auth });
  const asCaller = createClient(url, anonKey, { auth, global: { headers: { Authorization: `Bearer ${caller.token}` } } });
  const answer = await handlePlaces(await req.json().catch(() => null), {
    userId: caller.userId,
    key: (Deno.env.get('GOOGLE_PLACES_KEY') ?? '').trim(),
    fetch,
    service: (name, args) => service.rpc(name, args),
    asCaller: (name, args) => asCaller.rpc(name, args),
  });
  return jsonCors(answer.body, answer.status, req);
});
