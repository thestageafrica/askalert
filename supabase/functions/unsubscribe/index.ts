/**
 * One-click unsubscribe. The token in the link is signed and expires; it names one person, one mode and one group, and turns
 * exactly that group off for email. It works without signing in.
 *   POST ?t=<token>   (mail clients, RFC 8058 List-Unsubscribe-Post)  and
 *   POST {"token":"..."}  (the confirmation page on the site)  -> {"ok":true,"mode":"buyer","group":"quotes"}
 * GET answers with the same JSON and does nothing, so a link scanner that opens the address changes nothing.
 * Logs hold codes only: no token, address, name or id.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { verifyUnsubscribeToken } from '../_shared/auth-email/unsubscribe.ts';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, authorization, apikey, x-client-info',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
};

function json(data: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, 'content-type': 'application/json' } });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST' && request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);

  const secret = Deno.env.get('UNSUBSCRIBE_SECRET') ?? '';
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!secret || !supabaseUrl || !serviceKey) return json({ error: 'server_misconfigured' }, 500);

  const url = new URL(request.url);
  let token = url.searchParams.get('t') ?? '';
  if (!token && request.method === 'POST') {
    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
      token = typeof body?.token === 'string' ? body.token : '';
    }
  }

  const verdict = await verifyUnsubscribeToken(token, secret);
  if (!verdict.ok) {
    console.log(JSON.stringify({ event: 'unsubscribe_refused', code: verdict.code }));
    return json({ ok: false, error: verdict.code }, verdict.code === 'expired' ? 410 : 400);
  }
  if (request.method === 'GET') {
    return json({ ok: true, preview: true, mode: verdict.payload.mode, group: verdict.payload.group });
  }

  const client = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  // A newsletter link names the list entry, not a person.
  if (verdict.payload.group === 'newsletter') {
    const { error: listError } = await client.rpc('service_newsletter_unsubscribe', { p_id: verdict.payload.uid });
    if (listError) {
      console.log(JSON.stringify({ event: 'unsubscribe_failed', code: String(listError.code ?? 'rpc').slice(0, 20) }));
      return json({ ok: false, error: 'save_failed' }, 500);
    }
    console.log(JSON.stringify({ event: 'unsubscribe_done', group: 'newsletter' }));
    return json({ ok: true, mode: 'buyer', group: 'newsletter' });
  }
  const { error } = await client.rpc('service_set_notification_pref', {
    p_user_id: verdict.payload.uid,
    p_mode: verdict.payload.mode,
    p_channel: 'email',
    p_group: verdict.payload.group,
    p_on: false,
  });
  if (error) {
    console.log(JSON.stringify({ event: 'unsubscribe_failed', code: String(error.code ?? 'rpc').slice(0, 20) }));
    return json({ ok: false, error: 'save_failed' }, 500);
  }
  console.log(JSON.stringify({ event: 'unsubscribe_done', mode: verdict.payload.mode, group: verdict.payload.group }));
  return json({ ok: true, mode: verdict.payload.mode, group: verdict.payload.group });
});
