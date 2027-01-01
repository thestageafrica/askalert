/**
 * refund-payment: sends approved refunds to the payment provider and checks on them.
 *
 * Callers:
 *   1. A super admin with a JWT: { action: 'send', payment_id }. The claim RPC runs as that admin, so the database
 *      enforces the role and lets only one send run per payment.
 *   2. A super or operations admin: { action: 'check', attempt_id }.
 *   3. The scheduler with x-askalert-cron-secret: { action: 'check_stale' } (or the old 'process_pending').
 *      It only checks status. It never sends money.
 *   4. An admin starting a refund: { payment_id, reason_code, note, amount_minor? }. It is recorded, not sent.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';
import { checkRefund, refundHttpStatus, sendRefund, type RefundAttempt, type RefundDeps } from '../_shared/flw-refunds.ts';

type Svc = ReturnType<typeof createClient>;

const REASONS = new Set([
  'vendor_no_show', 'vendor_cancelled', 'no_job_price', 'wrong_person',
  'buyer_cancel_early', 'buyer_cancel_late', 'admin_goodwill', 'dispute_resolution',
]);

function json(data: unknown, status = 200, req?: Request): Response {
  return jsonCors(data, status, req);
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') return json({ code: 'method_not_allowed' }, 405, request);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey     = Deno.env.get('SUPABASE_ANON_KEY') ?? serviceKey;
  if (!supabaseUrl || !serviceKey) return json({ code: 'server_misconfigured' }, 500, request);

  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ code: 'invalid_json' }, 400, request);
  }

  const { data: settings } = await svc
    .from('payment_provider_settings').select('sandbox').eq('id', 'default').maybeSingle();
  const isSandbox = settings?.sandbox ?? true;
  const flwKey = isSandbox
    ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
    : (Deno.env.get('FLW_SECRET_KEY') ?? '');

  const deps: RefundDeps = {
    fetch,
    key: flwKey,
    rpc: async (fn, args) => {
      const { data, error } = await svc.rpc(fn, args);
      if (error) throw new Error(error.message.split(/\s/)[0] || 'database_error');
      return data;
    },
  };

  // ── Scheduler path ────────────────────────────────────────────────────────
  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  const provided = request.headers.get('x-askalert-cron-secret');
  if (cronSecret && provided === cronSecret) {
    if (body.action !== 'check_stale' && body.action !== 'process_pending') {
      return json({ code: 'unknown_action' }, 400, request);
    }
    const due = (await deps.rpc('service_refunds_to_check', {})) as RefundAttempt[];
    for (const attempt of due) {
      // One bad row must not stop the others.
      await checkRefund(deps, attempt).catch(() => console.error(JSON.stringify({ event: 'refund_check_failed', attempt_id: attempt.attempt_id })));
    }
    return json({ ok: true, checked: due.length }, 200, request);
  }

  // ── Admin path ────────────────────────────────────────────────────────────
  const auth = await verifyUser(request);
  if (!auth.ok) return auth.response;

  // Run as the admin so the database checks the role.
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: request.headers.get('authorization') ?? '' } },
  });
  const refused = (error: { code?: string; message: string }) => {
    const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : 422;
    return json({ code: error.message.split(/\s/)[0] || 'refund_failed' }, status, request);
  };

  /** A failure is never a 200: the screen shows its short reason. */
  const answer = async (work: () => Promise<Record<string, unknown>>) => {
    try {
      const result = await work();
      if (result.ok !== true) console.error(JSON.stringify({ event: 'refund_action_failed', action: body.action, code: result.code, reason: result.reason ?? null }));
      return json(result, refundHttpStatus(result), request);
    } catch (error) {
      const reason = String((error as Error)?.message ?? 'unknown').slice(0, 120);
      console.error(JSON.stringify({ event: 'refund_action_failed', action: body.action, code: 'not_recorded', reason }));
      return json({ ok: false, code: 'not_recorded', reason }, 500, request);
    }
  };

  if (body.action === 'send') {
    const { data, error } = await userClient.rpc('admin_claim_refund_send', { p_payment_id: String(body.payment_id ?? '') });
    if (error) return refused(error);
    const claim = data as RefundAttempt & { ok: boolean; code?: string };
    if (!claim.ok) return json(claim, refundHttpStatus(claim), request);
    return answer(() => sendRefund(deps, claim));
  }
  if (body.action === 'check') {
    const { data, error } = await userClient.rpc('admin_refund_attempt', { p_attempt_id: String(body.attempt_id ?? '') });
    if (error) return refused(error);
    return answer(() => checkRefund(deps, data as RefundAttempt, true));
  }

  const paymentId  = typeof body.payment_id === 'string' ? body.payment_id.trim() : '';
  const reasonCode = typeof body.reason_code === 'string' ? body.reason_code.trim() : '';
  const note       = typeof body.note === 'string' ? body.note.trim() : '';
  const amount     = body.amount_minor === undefined || body.amount_minor === null
    ? null : Number(body.amount_minor);

  if (!paymentId) return json({ code: 'payment_id_required' }, 400, request);
  if (!REASONS.has(reasonCode)) return json({ code: 'invalid_reason' }, 400, request);
  if (amount !== null && (!Number.isInteger(amount) || amount <= 0)) {
    return json({ code: 'invalid_amount' }, 400, request);
  }

  const { data: started, error } = await userClient.rpc('refund_booking_payment', {
    p_payment_id: paymentId,
    p_reason_code: reasonCode,
    p_note: note,
    p_amount_minor: amount,
  });
  if (error) return refused(error);
  return json(started, 200, request);
});
