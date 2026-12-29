/**
 * Prize winners' details. A winner sends them here and they are locked before they reach the database; a super admin who has just entered a new
 * code opens them here. The key is the secret PRIZE_WINNER_KEY. Never log a body, a detail, the key or an error text.
 *
 * Auth note: `verify_jwt = false` in `supabase/config.toml` (ES256 tokens are rejected by the legacy gateway check); the token is verified here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { verifyUser } from '../_shared/auth.ts';
import { jsonCors, preflight } from '../_shared/cors.ts';
import { handlePrizeDetails, readKeys } from '../_shared/prize-vault.ts';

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
  try {
    const answer = await handlePrizeDetails(await req.json().catch(() => null), {
      userId: caller.userId,
      keys: readKeys((name) => Deno.env.get(name)),
      service: (name, args) => service.rpc(name, args),
      asCaller: (name, args) => asCaller.rpc(name, args),
    });
    return jsonCors(answer.body, answer.status, req);
  } catch {
    console.log(JSON.stringify({ event: 'prize_details_failed' }));
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
