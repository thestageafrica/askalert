/**
 * refund-payment: starts a booking refund and sends it to the payment provider.
 *
 * Two callers:
 *   1. An admin (admin_super or admin_operations) with a JWT:
 *      { payment_id, reason_code, note, amount_minor? }
 *      The refund row is created by refund_booking_payment under the admin's own
 *      identity, so the database enforces the role and the note.
 *   2. The scheduler with x-askalert-cron-secret: { action: 'process_pending' }
 *      Picks up refunds that are still 'processing' and have no provider reference.
 *
 * Sandbox refunds finish inside the database. For live payments this function calls the
 * Flutterwave refund API, then service_complete_refund (or service_fail_refund).
 * Only IDs and error codes are logged.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';

type Svc = ReturnType<typeof createClient>;

const REASONS = new Set([
  'vendor_no_show', 'vendor_cancelled', 'no_job_price', 'wrong_person',
  'buyer_cancel_early', 'buyer_cancel_late', 'admin_goodwill', 'dispute_resolution',
]);

function json(data: unknown, status = 200, req?: Request): Response {
  return jsonCors(data, status, req);
}

/** Send one refund to Flutterwave and finish or fail it in the database. */
async function sendToProvider(svc: Svc, refundId: string, flwKey: string): Promise<Record<string, unknown>> {
  const { data: refund } = await svc
    .from('refunds')
    .select('id, payment_id, amount_minor, status, provider_ref')
    .eq('id', refundId)
    .maybeSingle();
  if (!refund) return { ok: false, code: 'refund_not_found' };
  if (refund.status !== 'processing' || refund.provider_ref) {
    return { ok: true, idempotent: true, status: refund.status };
  }

  const { data: pay } = await svc
    .from('payments')
    .select('provider, provider_ref, flw_tx_id')
    .eq('id', refund.payment_id)
    .maybeSingle();

  if (pay?.provider === 'sandbox') {
    const { data } = await svc.rpc('service_complete_refund', {
      p_refund_id: refundId, p_provider_ref: `sandbox_refund_${refundId}`,
    });
    return { ok: true, status: 'succeeded', completed: data };
  }

  // The numeric id has its own column. Older rows only have it in provider_ref (webhook wrote the id
  // there), so fall back to that when it is a short all-digit value, never to a flw_ref.
  const fromRef = /^\d{1,15}$/.test(String(pay?.provider_ref ?? '')) ? Number(pay?.provider_ref) : 0;
  const flwTxId = Number(pay?.flw_tx_id ?? 0) || fromRef;
  if (!flwKey || !Number.isSafeInteger(flwTxId) || flwTxId <= 0) {
    await svc.rpc('service_fail_refund', { p_refund_id: refundId, p_reason: 'provider_not_ready' });
    return { ok: false, code: 'provider_not_ready' };
  }

  try {
    const res = await fetch(`https://api.flutterwave.com/v3/transactions/${flwTxId}/refund`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${flwKey}`, 'content-type': 'application/json' },
      // Flutterwave takes naira; our amount is whole kobo.
      body: JSON.stringify({ amount: Number(refund.amount_minor) / 100 }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      status?: string; data?: { id?: number | string; status?: string };
    };
    if (res.ok && body.status === 'success') {
      const ref = String(body.data?.id ?? `flw_refund_${refundId}`);
      const { data } = await svc.rpc('service_complete_refund', {
        p_refund_id: refundId, p_provider_ref: ref,
      });
      return { ok: true, status: 'succeeded', completed: data };
    }
    await svc.rpc('service_fail_refund', { p_refund_id: refundId, p_reason: 'provider_rejected' });
    return { ok: false, code: 'provider_rejected' };
  } catch {
    // Network trouble: leave it 'processing' so the next scheduled run tries again.
    console.error(JSON.stringify({ event: 'refund_provider_unreachable', refund_id: refundId }));
    return { ok: false, code: 'provider_unreachable', retry: true };
  }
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

  // ── Scheduler path ────────────────────────────────────────────────────────
  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  const provided = request.headers.get('x-askalert-cron-secret');
  if (cronSecret && provided === cronSecret) {
    if (body.action !== 'process_pending') return json({ code: 'unknown_action' }, 400, request);
    const { data: pending } = await svc
      .from('refunds')
      .select('id')
      .eq('status', 'processing')
      .is('provider_ref', null)
      .not('reason_code', 'is', null)
      .order('created_at', { ascending: true })
      .limit(20);
    const results: Array<Record<string, unknown>> = [];
    for (const row of pending ?? []) {
      results.push({ refund_id: row.id, ...(await sendToProvider(svc, String(row.id), flwKey)) });
    }
    return json({ ok: true, processed: results.length, results }, 200, request);
  }

  // ── Admin path ────────────────────────────────────────────────────────────
  const auth = await verifyUser(request);
  if (!auth.ok) return auth.response;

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

  // Run as the admin so the database checks the role and the note.
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: request.headers.get('authorization') ?? '' } },
  });
  const { data: started, error } = await userClient.rpc('refund_booking_payment', {
    p_payment_id: paymentId,
    p_reason_code: reasonCode,
    p_note: note,
    p_amount_minor: amount,
  });
  if (error) {
    const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : 422;
    return json({ code: error.message.split(/\s/)[0] || 'refund_failed' }, status, request);
  }

  const result = started as Record<string, unknown>;
  if (result.status === 'processing' && typeof result.refund_id === 'string') {
    const sent = await sendToProvider(svc, result.refund_id, flwKey);
    return json({ ...result, provider: sent }, 200, request);
  }
  return json(result, 200, request);
});
