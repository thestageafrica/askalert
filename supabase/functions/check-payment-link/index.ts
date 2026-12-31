/**
 * check-payment-link: asked before a buyer's change replaces a payment (another split, a new invoice, a cancelled invoice).
 *
 * The database refuses such a change with link_check_needed:<payment id> while an old payment page may still be paid. The app calls
 * this function with that ID, and sends the change again when the answer is "clear". Only the buyer whose payment it is may ask.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';
import { clearOldLinks, LINK_ANSWER, type LinkRow } from '../_shared/payment-links.ts';
import { notePayerCard } from '../_shared/plug-card.ts';

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, request);
  const auth = await verifyUser(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as { payment_id?: unknown } | null;
  const paymentId = typeof body?.payment_id === 'string' ? body.payment_id.trim() : '';
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return jsonCors({ code: 'payment_id_required' }, 400, request);

  const svc = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: pay } = await svc.from('payments').select('id, buyer_user_id').eq('id', paymentId).maybeSingle();
  if (!pay || pay.buyer_user_id !== auth.userId) return jsonCors({ code: 'payment_not_found' }, 404, request);

  const { data: rows, error } = await svc.from('payment_attempts').select('id, tx_ref, checkout_url')
    .eq('payment_id', paymentId).is('link_closed_at', null).neq('status', 'completed').or(`checkout_url.not.is.null,link_started_at.gt.${new Date(Date.now() - 60_000).toISOString()}`);
  const { data: settings } = await svc.from('payment_provider_settings').select('sandbox').eq('id', 'default').maybeSingle();
  const live = Deno.env.get('FLW_SECRET_KEY') ?? '';
  const key = (settings?.sandbox ?? true) ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? live) : live;
  if (error || !key) return jsonCors({ code: LINK_ANSWER.unreachable.code }, LINK_ANSWER.unreachable.http, request);

  const answer = await clearOldLinks({
    fetch, key,
    rpc: (name, args) => svc.rpc(name, args),
    log: (fields) => console.log(JSON.stringify(fields)),
    confirmed: (txRef, data) => notePayerCard((name, args) => svc.rpc(name, args), txRef, data),
  }, paymentId, (rows ?? []) as LinkRow[]);
  if (answer === 'clear') return jsonCors({ ok: true }, 200, request);
  return jsonCors({ code: LINK_ANSWER[answer].code }, LINK_ANSWER[answer].http, request);
});
