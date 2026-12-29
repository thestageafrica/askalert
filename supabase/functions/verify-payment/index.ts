/**
 * verify-payment: server-side Flutterwave transaction verification for P129D invoices.
 *
 * Called by the checkout page on return from Flutterwave redirect, before the webhook
 * may have arrived. Idempotent: if the payment is already paid it returns that immediately.
 *
 * Flow:
 *   1. Verify buyer JWT
 *   2. Load payment row ownership + current status
 *   3. If already paid: return immediately (idempotent)
 *   4. Get tx_ref from request body or look up latest attempt via RPC
 *   5. Call FLW /v3/transactions/verify_by_reference?tx_ref=...
 *   6. Call service_apply_flutterwave_charge (which handles both legacy and P129D lookup)
 *   7. Return updated payment status
 *
 * Security: never trust client-supplied amounts or status values.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';
import { applyArgs, readFlwVerify, type FlwReading, type FlwVerifyData } from '../_shared/flw-verify.ts';
import { notePayerCard } from '../_shared/plug-card.ts';

function json(data: unknown, status = 200, req?: Request): Response {
  return jsonCors(data, status, req);
}

type FlwVerifyResponse = {
  status: string;
  data?: FlwVerifyData;
};

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') {
    return json({ code: 'method_not_allowed' }, 405, request);
  }

  // ── 1. Auth ───────────────────────────────────────────────────────────────
  const auth = await verifyUser(request);
  if (!auth.ok) return auth.response;
  const { userId } = auth;

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return json({ code: 'server_misconfigured' }, 500, request);
  }

  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── 2. Parse body ─────────────────────────────────────────────────────────
  let body: { payment_id?: string; tx_ref?: string } = {};
  try {
    body = (await request.json()) as { payment_id?: string; tx_ref?: string };
  } catch {
    return json({ code: 'invalid_json' }, 400, request);
  }

  const paymentId = typeof body.payment_id === 'string' ? body.payment_id.trim() : '';
  const txRefHint = typeof body.tx_ref     === 'string' ? body.tx_ref.trim()     : '';

  if (!paymentId) {
    return json({ code: 'payment_id_required' }, 400, request);
  }

  // ── 3. Load payment + ownership ───────────────────────────────────────────
  const { data: payRow, error: payErr } = await svc
    .from('payments')
    .select('id, buyer_user_id, status, amount_minor, currency, purpose, receipt_number, invoice_number, provider')
    .eq('id', paymentId)
    .maybeSingle();

  if (payErr || !payRow) {
    return json({ code: 'payment_not_found' }, 404, request);
  }

  if (payRow.buyer_user_id !== userId) {
    return json({ code: 'not_authorised' }, 403, request);
  }

  // ── 4. Already paid: return immediately ──────────────────────────────────
  if (payRow.status === 'paid') {
    return json({
      ok:             true,
      idempotent:     true,
      status:         'paid',
      payment_id:     paymentId,
      receipt_number: payRow.receipt_number ?? null,
      invoice_number: payRow.invoice_number ?? null,
    }, 200, request);
  }

  // Only attempt verification for payable statuses
  if (!['pending_payment', 'pending', 'processing', 'failed'].includes(payRow.status as string)) {
    return json({ code: 'payment_not_verifiable', status: payRow.status }, 409, request);
  }

  // ── 5. Get tx_ref ─────────────────────────────────────────────────────────
  // Use hint from client (from URL ?tx_ref=) or look up via RPC
  const userJwt = request.headers.get('authorization') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? serviceKey;
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: userJwt } },
  });

  let txRef = txRefHint;
  let flwTxId: number | null = null;

  if (!txRef) {
    const { data: attemptData, error: attemptErr } = await userClient.rpc(
      'buyer_get_payment_attempt_tx_ref',
      { p_payment_id: paymentId, p_tx_ref: null },
    );
    if (attemptErr || !attemptData?.ok) {
      return json({ code: 'no_payment_attempt', status: payRow.status }, 404, request);
    }
    txRef = String(attemptData.tx_ref ?? '');
    flwTxId = attemptData.flw_tx_id ?? null;
  }

  if (!txRef) {
    return json({ code: 'tx_ref_missing' }, 404, request);
  }

  // ── 6. Flutterwave verify by reference ────────────────────────────────────
  const { data: settings } = await svc
    .from('payment_provider_settings')
    .select('sandbox')
    .eq('id', 'default')
    .maybeSingle();
  const isSandbox = settings?.sandbox ?? true;
  const flwKey = isSandbox
    ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
    : (Deno.env.get('FLW_SECRET_KEY') ?? '');

  if (!flwKey) {
    return json({ code: 'payments_not_configured' }, 503, request);
  }

  let reading: FlwReading | null = null;
  let verified: FlwVerifyData | undefined;
  let verifiedFlwId = flwTxId;
  let verifiedTxRef = txRef;

  try {
    // Prefer flw_id verification if already known (more reliable than tx_ref lookup)
    const verifyUrl = verifiedFlwId
      ? `https://api.flutterwave.com/v3/transactions/${verifiedFlwId}/verify`
      : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`;

    const verifyRes = await fetch(verifyUrl, {
      headers: { Authorization: `Bearer ${flwKey}` },
    });

    if (verifyRes.ok) {
      const verifyJson = (await verifyRes.json()) as FlwVerifyResponse;
      verified = verifyJson.data;
      reading = readFlwVerify(verifyJson.data ?? {});
      verifiedFlwId = reading.flwTxId ?? verifiedFlwId;
      verifiedTxRef = reading.txRef ?? txRef;
    } else {
      // FLW API down: return current status, do not apply
      return json({
        ok:      false,
        code:    'flw_verify_unavailable',
        status:  payRow.status,
        message: 'Could not reach Flutterwave to verify. Please try again.',
      }, 200, request);
    }
  } catch {
    return json({
      ok:      false,
      code:    'flw_verify_error',
      status:  payRow.status,
      message: 'Flutterwave verification failed. Please try again.',
    }, 200, request);
  }

  // ── 7. Apply via the shared service function ───────────────────────────────
  if (!reading) return json({ ok: false, code: 'flw_verify_error', status: payRow.status }, 200, request);
  const eventId = `flutterwave:charge.completed:${verifiedFlwId ?? txRef}`;

  const { data: applyResult, error: applyErr } = await svc.rpc(
    'service_apply_flutterwave_charge',
    // paymentId is passed so a tx_ref that belongs to another payment is refused in the database.
    applyArgs(reading, verifiedTxRef, eventId, paymentId),
  );

  if (applyErr) {
    console.error(JSON.stringify({
      event:      'verify_payment_apply_failed',
      payment_id: paymentId,
      pg_code:    applyErr.code,
      pg_message: applyErr.message,
    }));
    return json({ code: 'apply_failed', message: applyErr.message }, 500, request);
  }

  const result = applyResult as Record<string, unknown>;

  if (!result.ok) {
    return json({
      ok:      false,
      code:    String(result.reason ?? 'apply_rejected'),
      status:  payRow.status,
      message: reasonMessage(String(result.reason ?? '')),
    }, 200, request);
  }

  await notePayerCard((name, args) => svc.rpc(name, args), verifiedTxRef, verified);

  // ── 8. Return updated status ──────────────────────────────────────────────
  const { data: updated } = await svc
    .from('payments')
    .select('status, receipt_number, invoice_number')
    .eq('id', paymentId)
    .maybeSingle();

  return json({
    ok:             true,
    idempotent:     Boolean(result.idempotent),
    status:         updated?.status ?? 'paid',
    payment_id:     paymentId,
    receipt_number: updated?.receipt_number ?? null,
    invoice_number: updated?.invoice_number ?? null,
  }, 200, request);
});

function reasonMessage(reason: string): string {
  switch (reason) {
    case 'amount_mismatch':  return 'Payment amount did not match the invoice. Contact support.';
    case 'flw_status_not_successful': return 'Flutterwave reported the payment as unsuccessful.';
    case 'payment_not_found': return 'Payment record not found.';
    case 'fee_shortfall': return 'Your card cost more to process than the fee shown. Open the invoice to pay the difference or cancel.';
    case 'payment_mismatch': return 'That reference belongs to a different payment.';
    default: return 'Verification could not be applied.';
  }
}
