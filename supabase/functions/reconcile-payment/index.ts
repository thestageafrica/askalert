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
import { applyArgs, readFlwVerify, type FlwReading, type FlwVerifyData } from '../_shared/flw-verify.ts';
import { notePayerCard } from '../_shared/plug-card.ts';

const STALE_ATTEMPT_SECONDS = 15 * 60; // 15 minutes

function json(data: unknown, status = 200, req?: Request): Response {
  return jsonCors(data, status, req);
}

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ event, ts: new Date().toISOString(), ...fields }));
}

type FlwVerifyResponse = {
  status: string;
  data?: FlwVerifyData;
  message?: string;
};

type Outcome = 'paid' | 'pending_payment' | 'processing' | 'already_paid' | 'no_attempt' | 'apply_error';

type AttemptRow = {
  id: string | null;
  tx_ref: string;
  status: string;
  created_at: string;
  flw_tx_id: number | null;
};

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') {
    return json({ code: 'method_not_allowed' }, 405, request);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    log('reconcile_misconfigured', {});
    return json({ code: 'server_misconfigured' }, 500, request);
  }

  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── 1. Auth: buyer JWT or service_role bypass ─────────────────────────────
  const authHeader = request.headers.get('authorization') ?? '';
  const isCronOrServiceRole = authHeader.includes(serviceKey);

  let buyerId: string | null = null;
  if (!isCronOrServiceRole) {
    const auth = await verifyUser(request);
    if (!auth.ok) {
      log('reconcile_auth_failed', {});
      return auth.response;
    }
    buyerId = auth.userId;
  }

  // ── 2. Parse body ─────────────────────────────────────────────────────────
  let body: { payment_id?: string; tx_ref?: string; reason?: string } = {};
  try {
    body = (await request.json()) as { payment_id?: string; tx_ref?: string; reason?: string };
  } catch {
    log('reconcile_invalid_json', {});
    return json({ code: 'invalid_json' }, 400, request);
  }

  const paymentId = typeof body.payment_id === 'string' ? body.payment_id.trim() : '';
  const txRefHint = typeof body.tx_ref     === 'string' ? body.tx_ref.trim()     : '';

  if (!paymentId) {
    log('reconcile_missing_payment_id', {});
    return json({ code: 'payment_id_required' }, 400, request);
  }

  log('reconcile_start', {
    payment_id: paymentId,
    tx_ref_hint_suffix: txRefHint ? txRefHint.slice(-16) : null,
    caller: isCronOrServiceRole ? 'service_role' : 'buyer',
  });

  // ── 3. Load payment + ownership ───────────────────────────────────────────
  const { data: payRow, error: payErr } = await svc
    .from('payments')
    .select('id, buyer_user_id, status, amount_minor, currency, purpose, receipt_number, invoice_number, provider, tx_ref')
    .eq('id', paymentId)
    .maybeSingle();

  if (payErr || !payRow) {
    log('reconcile_payment_not_found', { payment_id: paymentId, pg_message: payErr?.message ?? null });
    return json({ code: 'payment_not_found' }, 404, request);
  }

  // A super admin checking from the payment page sends a reason. The database checks the role and records it.
  let staffCheck = false;
  if (buyerId && body.reason) {
    const asCaller = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: refused } = await asCaller.rpc('admin_request_provider_check', { p_payment_id: paymentId, p_reason: body.reason });
    if (refused) {
      log('reconcile_not_authorised', { payment_id: paymentId });
      return json({ code: 'not_authorised' }, 403, request);
    }
    staffCheck = true;
  }

  if (buyerId && !staffCheck && payRow.buyer_user_id !== buyerId) {
    log('reconcile_not_authorised', { payment_id: paymentId });
    return json({ code: 'not_authorised' }, 403, request);
  }

  log('reconcile_payment_loaded', {
    payment_id: paymentId,
    status: payRow.status,
    amount_minor: payRow.amount_minor,
    currency: payRow.currency,
    purpose: payRow.purpose,
    payments_tx_ref_suffix: payRow.tx_ref ? String(payRow.tx_ref).slice(-16) : null,
  });

  // ── 4. Already paid: idempotent success ───────────────────────────────────
  if (payRow.status === 'paid') {
    log('reconcile_already_paid', { payment_id: paymentId });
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
    log('reconcile_not_reconcilable', { payment_id: paymentId, status: payRow.status });
    return json({ code: 'payment_not_reconcilable', status: payRow.status }, 409, request);
  }

  // ── 5. Load open attempts ─────────────────────────────────────────────────
  const { data: attempts } = await svc
    .from('payment_attempts')
    .select('id, tx_ref, status, created_at, flw_tx_id')
    .eq('payment_id', paymentId)
    .eq('status', 'open')
    .order('created_at', { ascending: false });

  const openAttempts = (attempts ?? []) as AttemptRow[];

  log('reconcile_open_attempts', {
    payment_id: paymentId,
    count: openAttempts.length,
    suffixes: openAttempts.map((a) => a.tx_ref.slice(-16)),
  });

  // If a tx_ref hint was supplied (from URL ?tx_ref=), prioritise that attempt.
  // If the hint matches no open attempt, still verify the hint itself against FLW
  // (buyer may have paid on a ref that is no longer open, or URL differs).
  const hintedAttempt = txRefHint
    ? openAttempts.find((a) => a.tx_ref === txRefHint)
    : null;

  let attemptsToCheck: AttemptRow[] = hintedAttempt
    ? [hintedAttempt, ...openAttempts.filter((a) => a.id !== hintedAttempt.id)]
    : [...openAttempts];

  if (txRefHint && !hintedAttempt) {
    log('reconcile_hint_not_in_open_attempts', {
      payment_id: paymentId,
      tx_ref_hint_suffix: txRefHint.slice(-16),
    });
    attemptsToCheck = [
      {
        id: null,
        tx_ref: txRefHint,
        status: 'open',
        created_at: new Date().toISOString(),
        flw_tx_id: null,
      },
      ...attemptsToCheck,
    ];
  }

  const fallbackTxRef = payRow.tx_ref && !attemptsToCheck.length ? String(payRow.tx_ref) : null;

  if (!attemptsToCheck.length && !fallbackTxRef) {
    log('reconcile_no_attempt', { payment_id: paymentId, status: payRow.status });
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
  const flwKeyName = isSandbox
    ? (Deno.env.get('FLW_SECRET_KEY_TEST') ? 'FLW_SECRET_KEY_TEST' : 'FLW_SECRET_KEY')
    : 'FLW_SECRET_KEY';
  const flwKey = isSandbox
    ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
    : (Deno.env.get('FLW_SECRET_KEY') ?? '');

  if (!flwKey) {
    log('reconcile_flw_key_missing', { payment_id: paymentId, sandbox: isSandbox, expected: flwKeyName });
    return json({ code: 'payments_not_configured' }, 503, request);
  }

  log('reconcile_flw_key_ready', {
    payment_id: paymentId,
    sandbox: isSandbox,
    key_source: flwKeyName,
    key_prefix: flwKey.slice(0, 12),
  });

  // ── 7. Verify attempts with Flutterwave ───────────────────────────────────
  const checkList: AttemptRow[] = attemptsToCheck.length > 0
    ? attemptsToCheck
    : [{
        id: null,
        tx_ref: fallbackTxRef!,
        status: 'open',
        created_at: payRow.tx_ref ? new Date().toISOString() : new Date(0).toISOString(),
        flw_tx_id: null,
      }];

  let finalOutcome: Outcome = 'processing';
  let finalReceiptNumber: string | null = null;
  let finalInvoiceNumber: string | null = null;
  let attemptAgeSeconds: number | null = null;
  let lastDetail: string | null = null;
  let lastApplyError: string | null = null;

  for (const attempt of checkList) {
    const ageSeconds = (Date.now() - new Date(attempt.created_at).getTime()) / 1000;
    attemptAgeSeconds = ageSeconds;

    const verifyUrl = attempt.flw_tx_id
      ? `https://api.flutterwave.com/v3/transactions/${attempt.flw_tx_id}/verify`
      : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(attempt.tx_ref)}`;

    log('reconcile_flw_verify_start', {
      payment_id: paymentId,
      attempt_id: attempt.id,
      tx_ref_suffix: attempt.tx_ref.slice(-16),
      flw_tx_id: attempt.flw_tx_id,
      age_seconds: Math.round(ageSeconds),
      verify_mode: attempt.flw_tx_id ? 'by_id' : 'by_reference',
    });

    let flwStatus = 'unknown';
    let flwAmountMinor = 0;
    let flwCurrency = 'NGN';
    let reading: FlwReading | null = null;
    let verified: FlwVerifyData | undefined;
    let flwId: number | null = attempt.flw_tx_id ?? null;
    let flwTxRef = attempt.tx_ref;
    let flwHttpStatus = 0;

    try {
      const verifyRes = await fetch(verifyUrl, {
        headers: { Authorization: `Bearer ${flwKey}` },
      });
      flwHttpStatus = verifyRes.status;

      if (verifyRes.ok) {
        const j = (await verifyRes.json()) as FlwVerifyResponse;
        const vd = j.data ?? {};
        flwStatus      = String(vd.status ?? 'unknown').toLowerCase();
        flwAmountMinor = Number.isFinite(Number(vd.amount)) ? Math.round(Number(vd.amount) * 100) : 0;
        flwCurrency    = String(vd.currency ?? 'NGN').toUpperCase();
        flwId          = vd.id ?? flwId;
        flwTxRef       = String(vd.tx_ref ?? attempt.tx_ref);
        reading        = readFlwVerify(vd);
        verified       = vd;
        log('reconcile_flw_verify_ok', {
          payment_id: paymentId,
          tx_ref_suffix: attempt.tx_ref.slice(-16),
          flw_status: flwStatus,
          flw_amount_major: vd.amount ?? null,
          flw_amount_minor: flwAmountMinor,
          flw_currency: flwCurrency,
          flw_id: flwId,
          expected_amount_minor: payRow.amount_minor,
          expected_currency: payRow.currency,
          amount_match: flwAmountMinor === payRow.amount_minor,
          currency_match: flwCurrency === String(payRow.currency).toUpperCase(),
        });
      } else if (verifyRes.status === 404) {
        flwStatus = 'not_found';
        log('reconcile_flw_not_found', {
          payment_id: paymentId,
          tx_ref_suffix: attempt.tx_ref.slice(-16),
          http: 404,
        });
      } else {
        const errBody = await verifyRes.text().catch(() => '');
        log('reconcile_flw_verify_http_error', {
          payment_id: paymentId,
          tx_ref_suffix: attempt.tx_ref.slice(-16),
          http: verifyRes.status,
          body_prefix: errBody.slice(0, 200),
        });
        lastDetail = `flw_http_${verifyRes.status}`;
        continue;
      }
    } catch (err) {
      log('reconcile_flw_verify_fetch_error', {
        payment_id: paymentId,
        tx_ref_suffix: attempt.tx_ref.slice(-16),
        message: err instanceof Error ? err.message : 'unknown',
      });
      lastDetail = 'flw_fetch_error';
      continue;
    }

    const eventId = `flutterwave:charge.completed:${flwId ?? flwTxRef}`;

    if ((flwStatus === 'successful' || flwStatus === 'completed') && reading) {
      log('reconcile_apply_start', {
        payment_id: paymentId,
        tx_ref_suffix: flwTxRef.slice(-16),
        flw_amount_minor: flwAmountMinor,
        flw_currency: flwCurrency,
        flw_id: flwId,
        event_id: eventId,
      });

      const { data: applyResult, error: applyErr } = await svc.rpc(
        'service_apply_flutterwave_charge',
        applyArgs(reading, flwTxRef, eventId, paymentId),
      );

      if (applyErr) {
        lastApplyError = applyErr.message;
        lastDetail = 'apply_rpc_error';
        log('reconcile_apply_failed', {
          payment_id: paymentId,
          tx_ref_suffix: flwTxRef.slice(-16),
          pg_code: applyErr.code,
          pg_message: applyErr.message,
          pg_details: applyErr.details,
          pg_hint: applyErr.hint,
        });
        // Do not silently swallow — surface as apply_error after loop if nothing else wins.
        continue;
      }

      const r = applyResult as Record<string, unknown>;
      log('reconcile_apply_result', {
        payment_id: paymentId,
        tx_ref_suffix: flwTxRef.slice(-16),
        result: r,
      });

      if (r.ok) {
        await notePayerCard((name, args) => svc.rpc(name, args), flwTxRef, verified);
        const { data: updated } = await svc
          .from('payments')
          .select('status, receipt_number, invoice_number, verified_at, provider_ref')
          .eq('id', paymentId)
          .maybeSingle();
        finalOutcome       = 'paid';
        finalReceiptNumber = updated?.receipt_number ?? null;
        finalInvoiceNumber = updated?.invoice_number ?? null;
        lastDetail         = 'paid';
        log('reconcile_paid', {
          payment_id: paymentId,
          status: updated?.status,
          verified_at: updated?.verified_at ?? null,
          provider_ref_set: Boolean(updated?.provider_ref),
          receipt_number: finalReceiptNumber,
          invoice_number: finalInvoiceNumber,
        });
        break;
      }

      lastDetail = `apply_rejected:${String(r.reason ?? 'unknown')}`;
      log('reconcile_apply_rejected', {
        payment_id: paymentId,
        reason: r.reason ?? null,
        result: r,
      });
      // amount_mismatch / payment_not_found: keep trying other attempts
      continue;

    } else if (
      flwStatus === 'failed' ||
      flwStatus === 'cancelled' ||
      flwStatus === 'not_found' ||
      (flwStatus === 'pending' && ageSeconds >= STALE_ATTEMPT_SECONDS)
    ) {
      const reason = flwStatus === 'not_found'
        ? 'flw_not_found'
        : flwStatus === 'pending' ? 'flw_pending_timed_out'
        : `flw_${flwStatus}`;

      log('reconcile_close_attempt', {
        payment_id: paymentId,
        attempt_id: attempt.id,
        tx_ref_suffix: attempt.tx_ref.slice(-16),
        flw_status: flwStatus,
        age_seconds: Math.round(ageSeconds),
        reason,
        flw_http: flwHttpStatus,
      });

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
      lastDetail = reason;
      break;

    } else if (flwStatus === 'pending' && ageSeconds < STALE_ATTEMPT_SECONDS) {
      log('reconcile_still_pending', {
        payment_id: paymentId,
        tx_ref_suffix: attempt.tx_ref.slice(-16),
        age_seconds: Math.round(ageSeconds),
        stale_after: STALE_ATTEMPT_SECONDS,
      });
      finalOutcome = 'processing';
      lastDetail = 'flw_pending_fresh';
    } else {
      log('reconcile_unknown_flw_status', {
        payment_id: paymentId,
        tx_ref_suffix: attempt.tx_ref.slice(-16),
        flw_status: flwStatus,
      });
      lastDetail = `flw_unknown:${flwStatus}`;
    }
  }

  // ── 8. Return ─────────────────────────────────────────────────────────────
  const { data: finalPay } = await svc
    .from('payments')
    .select('status, receipt_number, invoice_number, verified_at, provider_ref')
    .eq('id', paymentId)
    .maybeSingle();

  if (finalOutcome === 'processing' && lastApplyError) {
    finalOutcome = 'apply_error';
  }

  log('reconcile_done', {
    payment_id: paymentId,
    outcome: finalOutcome,
    status: finalPay?.status ?? payRow.status,
    verified_at: finalPay?.verified_at ?? null,
    detail: lastDetail,
    apply_error: lastApplyError,
    attempt_age_seconds: attemptAgeSeconds,
  });

  const responseBody: Record<string, unknown> = {
    ok:                  finalOutcome !== 'apply_error',
    outcome:             finalOutcome,
    status:              finalPay?.status ?? payRow.status,
    payment_id:          paymentId,
    attempt_age_seconds: attemptAgeSeconds,
    receipt_number:      finalReceiptNumber ?? finalPay?.receipt_number ?? null,
    invoice_number:      finalInvoiceNumber ?? finalPay?.invoice_number ?? null,
    detail:              lastDetail,
  };
  if (lastApplyError) {
    responseBody.apply_error = lastApplyError;
    responseBody.code = 'apply_failed';
  }

  return json(responseBody, finalOutcome === 'apply_error' ? 500 : 200, request);
});
