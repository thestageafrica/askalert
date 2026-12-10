/**
 * reconcile-payment: the ONLY path that moves an invoice out of 'processing'.
 *
 * Called by:
 *   - Checkout page on return from Flutterwave redirect
 *   - "Check again" button
 *   - pg_cron via process-jobs every 2 minutes (reconcile_processing=true)
 *   - Flutterwave webhook processing (process-jobs)
 *
 * State machine (per open attempt):
 *   FLW: successful + amount/currency match  → paid (via service_apply_flutterwave_charge)
 *   FLW: failed | cancelled                  → close attempt, payment → pending_payment
 *   FLW: not found (404 / no data)           → close attempt, payment → pending_payment
 *   FLW: pending  + attempt ≥ 15 min old     → close attempt, payment → pending_payment
 *   FLW: pending  + attempt < 15 min old     → no change, stay processing
 *
 * Auth: accepts authenticated buyer JWT (from checkout page) OR service_role key (from cron).
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';

const STALE_ATTEMPT_SECONDS = 15 * 60; // 15 minutes

function json(data: unknown, status = 200, req?: Request): Response {
  return jsonCors(data, status, req);
}

type FlwVerifyResponse = {
  status: string;
  data?: {
    status?: string;
    amount?: number;
    currency?: string;
    tx_ref?: string;
    flw_ref?: string;
    id?: number;
  };
  message?: string;
};

type Outcome = 'paid' | 'pending_payment' | 'processing' | 'already_paid' | 'no_attempt';

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') {
    return json({ code: 'method_not_allowed' }, 405, request);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return json({ code: 'server_misconfigured' }, 500, request);
  }

  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── 1. Auth: buyer JWT or service_role bypass ─────────────────────────────
  // Service-role callers (pg_cron, process-jobs) pass the service key directly.
  const authHeader = request.headers.get('authorization') ?? '';
  const isCronOrServiceRole = authHeader.includes(serviceKey);

  let buyerId: string | null = null;
  if (!isCronOrServiceRole) {
    const auth = await verifyUser(request);
    if (!auth.ok) return auth.response;
    buyerId = auth.userId;
  }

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
    .select('id, buyer_user_id, status, amount_minor, currency, purpose, receipt_number, invoice_number, provider, tx_ref')
    .eq('id', paymentId)
    .maybeSingle();

  if (payErr || !payRow) {
    return json({ code: 'payment_not_found' }, 404, request);
  }

  if (buyerId && payRow.buyer_user_id !== buyerId) {
    return json({ code: 'not_authorised' }, 403, request);
  }

  // ── 4. Already paid: idempotent success ───────────────────────────────────
  if (payRow.status === 'paid') {
    return json({
      ok:             true,
      outcome:        'already_paid' as Outcome,
      status:         'paid',
      payment_id:     paymentId,
      receipt_number: payRow.receipt_number ?? null,
      invoice_number: payRow.invoice_number ?? null,
    }, 200, request);
  }

  // Only reconcile payable statuses
  if (!['pending_payment', 'pending', 'processing', 'failed'].includes(payRow.status as string)) {
    return json({ code: 'payment_not_reconcilable', status: payRow.status }, 409, request);
  }

  // ── 5. Load open attempts ─────────────────────────────────────────────────
  const { data: attempts } = await svc
    .from('payment_attempts')
    .select('id, tx_ref, status, created_at, flw_tx_id')
    .eq('payment_id', paymentId)
    .eq('status', 'open')
    .order('created_at', { ascending: false });

  const openAttempts = (attempts ?? []) as Array<{
    id: string; tx_ref: string; status: string; created_at: string; flw_tx_id: number | null;
  }>;

  // If a tx_ref hint was supplied (from URL ?tx_ref=), prioritise that attempt
  const hintedAttempt = txRefHint
    ? openAttempts.find((a) => a.tx_ref === txRefHint)
    : null;
  const attemptsToCheck = hintedAttempt
    ? [hintedAttempt, ...openAttempts.filter((a) => a.id !== hintedAttempt.id)]
    : openAttempts;

  // Also include payments.tx_ref as fallback if no open attempt found
  const fallbackTxRef = payRow.tx_ref && !attemptsToCheck.length ? payRow.tx_ref : null;

  if (!attemptsToCheck.length && !fallbackTxRef) {
    return json({
      ok:         true,
      outcome:    'no_attempt' as Outcome,
      status:     payRow.status,
      payment_id: paymentId,
    }, 200, request);
  }

  // ── 6. Load FLW key ───────────────────────────────────────────────────────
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

  // ── 7. Verify attempts with Flutterwave ───────────────────────────────────
  const checkList = attemptsToCheck.length > 0
    ? attemptsToCheck
    : [{ id: null, tx_ref: fallbackTxRef!, status: 'open', created_at: payRow.tx_ref ? new Date().toISOString() : new Date(0).toISOString(), flw_tx_id: null }];

  let finalOutcome: Outcome = 'processing';
  let finalReceiptNumber: string | null = null;
  let finalInvoiceNumber: string | null = null;
  let attemptAgeSeconds: number | null = null;

  for (const attempt of checkList) {
    const ageSeconds = (Date.now() - new Date(attempt.created_at).getTime()) / 1000;
    attemptAgeSeconds = ageSeconds;

    // Build FLW verify URL
    const verifyUrl = attempt.flw_tx_id
      ? `https://api.flutterwave.com/v3/transactions/${attempt.flw_tx_id}/verify`
      : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(attempt.tx_ref)}`;

    let flwStatus = 'unknown';
    let flwAmountMinor = 0;
    let flwCurrency = 'NGN';
    let flwRef = '';
    let flwId: number | null = attempt.flw_tx_id ?? null;
    let flwTxRef = attempt.tx_ref;

    try {
      const verifyRes = await fetch(verifyUrl, {
        headers: { Authorization: `Bearer ${flwKey}` },
      });

      if (verifyRes.ok) {
        const j = (await verifyRes.json()) as FlwVerifyResponse;
        const vd = j.data ?? {};
        flwStatus    = String(vd.status ?? 'unknown').toLowerCase();
        flwAmountMinor = Number.isFinite(Number(vd.amount)) ? Math.round(Number(vd.amount) * 100) : 0;
        flwCurrency  = String(vd.currency ?? 'NGN');
        flwId        = vd.id ?? flwId;
        flwTxRef     = String(vd.tx_ref ?? attempt.tx_ref);
        flwRef       = String(vd.flw_ref ?? vd.id ?? '');
      } else if (verifyRes.status === 404) {
        flwStatus = 'not_found';
      } else {
        // FLW API error — log and skip this attempt
        console.error(JSON.stringify({ event: 'flw_verify_http_error', status: verifyRes.status, tx_ref: attempt.tx_ref }));
        continue;
      }
    } catch {
      console.error(JSON.stringify({ event: 'flw_verify_fetch_error', tx_ref: attempt.tx_ref }));
      continue;
    }

    const eventId = `flutterwave:charge.completed:${flwId ?? flwTxRef}`;

    if (flwStatus === 'successful' || flwStatus === 'completed') {
      // Apply via the idempotent shared function
      const { data: applyResult, error: applyErr } = await svc.rpc(
        'service_apply_flutterwave_charge',
        {
          p_tx_ref:            flwTxRef,
          p_provider_ref:      flwRef,
          p_provider_event_id: eventId,
          p_amount_minor:      flwAmountMinor,
          p_currency:          flwCurrency,
          p_flw_status:        flwStatus,
        },
      );

      if (applyErr) {
        console.error(JSON.stringify({ event: 'reconcile_apply_failed', payment_id: paymentId, pg_message: applyErr.message }));
        continue;
      }

      const r = applyResult as Record<string, unknown>;
      if (r.ok) {
        // Reload to get receipt/invoice numbers
        const { data: updated } = await svc
          .from('payments')
          .select('status, receipt_number, invoice_number')
          .eq('id', paymentId)
          .maybeSingle();
        finalOutcome       = 'paid';
        finalReceiptNumber = updated?.receipt_number ?? null;
        finalInvoiceNumber = updated?.invoice_number ?? null;
        break; // done — payment is paid
      }
      // amount_mismatch or other non-ok result: fall through to close attempt

    } else if (
      flwStatus === 'failed' ||
      flwStatus === 'cancelled' ||
      flwStatus === 'not_found' ||
      (flwStatus === 'pending' && ageSeconds >= STALE_ATTEMPT_SECONDS)
    ) {
      // Close this attempt and return payment to pending_payment
      const reason = flwStatus === 'not_found'
        ? 'flw_not_found'
        : flwStatus === 'pending' ? 'flw_pending_timed_out'
        : `flw_${flwStatus}`;

      if (attempt.id) {
        await svc
          .from('payment_attempts')
          .update({ status: 'timed_out', updated_at: new Date().toISOString() })
          .eq('id', attempt.id)
          .eq('status', 'open');
      }

      await svc.rpc('close_stale_payment_attempt', {
        p_payment_id: paymentId,
        p_reason:     reason,
      });

      finalOutcome = 'pending_payment';
      break;

    } else if (flwStatus === 'pending' && ageSeconds < STALE_ATTEMPT_SECONDS) {
      // Fresh pending — tell client to keep waiting
      finalOutcome = 'processing';
      // Don't break; check remaining attempts in case another succeeded
    }
  }

  // ── 8. Return ─────────────────────────────────────────────────────────────
  // Re-read payment status in case something changed
  const { data: finalPay } = await svc
    .from('payments')
    .select('status, receipt_number, invoice_number')
    .eq('id', paymentId)
    .maybeSingle();

  return json({
    ok:                  true,
    outcome:             finalOutcome,
    status:              finalPay?.status ?? payRow.status,
    payment_id:          paymentId,
    attempt_age_seconds: attemptAgeSeconds,
    receipt_number:      finalReceiptNumber ?? finalPay?.receipt_number ?? null,
    invoice_number:      finalInvoiceNumber ?? finalPay?.invoice_number ?? null,
  }, 200, request);
});
