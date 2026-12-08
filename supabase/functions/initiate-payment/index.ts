/**
 * initiate-payment: creates a Flutterwave hosted checkout link for a pending payment.
 *
 * Supports every payment purpose:
 *   booking / booking_fee / inspection_fee / inspection_balance /
 *   job_balance / service_payment / milestone — booking flows (booking FK present)
 *   buyer_starter / vendor_pro / credit_topup / plan — plan & credit flows (no booking FK)
 *
 * Flow:
 *   1. Verify user JWT (verifyUser helper — never trusts user_id from body)
 *   2. Load payment row by id (service role — no RLS filter)
 *   3. Ownership check: buyer_user_id == authenticated user
 *   4. Idempotent: if checkout_url already set, return it
 *   5. Build Flutterwave payload using tx_ref from the row (server-generated)
 *   6. POST /v3/payments → get link, store via service_set_payment_checkout_url
 *      which also updates provider from 'sandbox' → 'flutterwave'
 *
 * Money rule: amount_minor is in kobo (integer). ONE conversion here: kobo / 100 = Naira.
 * Security: never log PII, never log secret key values, never trust user-supplied amounts.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';

function json(data: unknown, status = 200, req?: Request): Response {
  return jsonCors(data, status, req);
}

/** Convert kobo integer to Naira float for Flutterwave (major-unit currency). */
function koboToNaira(kobo: number): number {
  return Math.round(kobo) / 100;
}

type FlwPaymentResponse = {
  status: string;
  message: string;
  data?: { link?: string };
};

type PaymentRow = {
  id: string;
  tx_ref: string | null;
  amount_minor: number;
  currency: string;
  purpose: string;
  status: string;
  checkout_url: string | null;
  meta: Record<string, unknown>;
  buyer_user_id: string;
  booking_id: string | null;
  inspection_booking_id: string | null;
  provider: string;
  idempotency_key: string | null;
};

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') {
    return json({ code: 'method_not_allowed' }, 405, request);
  }

  // ── 1. Auth ───────────────────────────────────────────────────────────────
  const auth = await verifyUser(request);
  if (!auth.ok) return auth.response;
  const { userId, email: userEmail } = auth;

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return json({ code: 'server_misconfigured' }, 500, request);
  }

  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── 2. Parse body ──────────────────────────────────────────────────────────
  let body: { payment_id?: string } = {};
  try {
    body = (await request.json()) as { payment_id?: string };
  } catch {
    return json({ code: 'invalid_json' }, 400, request);
  }

  const paymentId = typeof body.payment_id === 'string' ? body.payment_id.trim() : '';
  if (!paymentId) {
    return json({ code: 'payment_id_required' }, 400, request);
  }

  // ── 3. Load payment row (service role — bypasses RLS) ─────────────────────
  const { data: payRow, error: payErr } = await svc
    .from('payments')
    .select([
      'id', 'tx_ref', 'amount_minor', 'currency', 'purpose', 'status',
      'checkout_url', 'meta', 'buyer_user_id', 'booking_id',
      'inspection_booking_id', 'provider', 'idempotency_key',
    ].join(', '))
    .eq('id', paymentId)
    .maybeSingle();

  if (payErr) {
    // Log the actual DB error so we can diagnose schema/cache issues.
    console.error(JSON.stringify({
      event: 'payment_lookup_error',
      payment_id: paymentId,
      pg_code: payErr.code,
      hint: payErr.hint,
      details: payErr.details,
    }));
    return json({ code: 'payment_not_found', message: 'Payment record could not be loaded.' }, 404, request);
  }
  if (!payRow) {
    return json({ code: 'payment_not_found', message: 'Payment record not found.' }, 404, request);
  }

  const pay = payRow as PaymentRow;

  // ── 4. Ownership check ────────────────────────────────────────────────────
  if (pay.buyer_user_id !== userId) {
    return json({ code: 'not_authorised' }, 403, request);
  }

  // Amount validation — always from the DB row, never the client.
  if (!pay.amount_minor || pay.amount_minor <= 0) {
    return json({ code: 'amount_invalid', message: 'Payment amount is invalid.' }, 400, request);
  }

  if (pay.status !== 'pending') {
    return json({
      ok: false,
      code: 'payment_not_pending',
      status: pay.status,
      checkout_url: pay.checkout_url,
    }, 200, request);
  }

  // ── 5. Idempotent: return existing checkout_url if already set ────────────
  if (pay.checkout_url) {
    return json({
      ok: true,
      checkout_url: pay.checkout_url,
      payment_id: pay.id,
      tx_ref: pay.tx_ref,
      idempotent: true,
    }, 200, request);
  }

  // ── 6. Load provider settings ─────────────────────────────────────────────
  const { data: settings } = await svc
    .from('payment_provider_settings')
    .select('sandbox, redirect_base_url')
    .eq('id', 'default')
    .maybeSingle();

  const sandbox     = settings?.sandbox ?? true;
  const redirectBase = (settings?.redirect_base_url ?? 'https://askalert.com').replace(/\/$/, '');
  const redirectUrl  = `${redirectBase}/app/payment/return/?payment=${encodeURIComponent(pay.id)}`;

  // ── 7. FLW key ────────────────────────────────────────────────────────────
  const flwKey = sandbox
    ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
    : (Deno.env.get('FLW_SECRET_KEY') ?? '');

  if (!flwKey) {
    const expectedName = sandbox ? 'FLW_SECRET_KEY_TEST (or FLW_SECRET_KEY)' : 'FLW_SECRET_KEY';
    console.error(JSON.stringify({
      event: 'flw_key_missing',
      expected_secret: expectedName,
      sandbox,
      action: 'Add secret in Supabase Dashboard > Edge Functions > Secrets',
    }));
    try {
      await svc.rpc('notify_admins', {
        p_event_key: 'admin.ops_alert',
        p_params: { message: 'FLW payment key missing', detail: expectedName, sandbox },
        p_deep_link: '/provider-settings/',
        p_dedupe_key: `flw_key_missing:${sandbox ? 'test' : 'live'}`,
      });
    } catch { /* best-effort */ }
    return json({ code: 'payments_not_configured', message: 'Flutterwave key not set.' }, 503, request);
  }

  // ── 8. tx_ref — use the one stored in the row (server-generated by RPC) ──
  // If somehow missing (pre-RPC rows), generate one now and store it.
  let txRef = pay.tx_ref;
  if (!txRef) {
    txRef = `aa_${pay.purpose}_${userId.replace(/-/g, '')}_${Date.now().toString(36)}`;
    await svc
      .from('payments')
      .update({ tx_ref: txRef })
      .eq('id', pay.id);
  }

  // ── 9. Call Flutterwave Standard checkout ──────────────────────────────────
  const logoUrl = Deno.env.get('EMAIL_LOGO_URL') ?? 'https://www.askalert.com/brand/askalert-logo-email.png';

  const flwPayload = {
    tx_ref: txRef,
    amount: koboToNaira(pay.amount_minor),
    currency: pay.currency,
    redirect_url: redirectUrl,
    customer: {
      email: userEmail,
      name: 'AskAlert user',
    },
    meta: {
      payment_id: pay.id,
      purpose:    pay.purpose,
      sandbox,
    },
    customizations: {
      title:       'AskAlert',
      description: descriptionForPurpose(pay.purpose),
      logo:        logoUrl,
    },
  };

  let flwLink: string;
  try {
    const res = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: {
        Authorization:  `Bearer ${flwKey}`,
        'Content-Type': 'application/json',
        Accept:         'application/json',
      },
      body: JSON.stringify(flwPayload),
    });

    const flwJson = (await res.json()) as FlwPaymentResponse;
    if (!res.ok || flwJson.status !== 'success' || !flwJson.data?.link) {
      console.error(JSON.stringify({
        event: 'flw_create_payment_failed',
        http_status: res.status,
        flw_status: flwJson.status,
        payment_id: pay.id,
        purpose: pay.purpose,
      }));
      return json({ code: 'flutterwave_error', message: 'Flutterwave could not start the payment.' }, 502, request);
    }
    flwLink = flwJson.data.link;
  } catch (err) {
    console.error(JSON.stringify({
      event: 'flw_create_payment_error',
      msg: err instanceof Error ? err.message : 'unknown',
      payment_id: pay.id,
    }));
    return json({ code: 'flutterwave_error', message: 'Flutterwave could not start the payment.' }, 502, request);
  }

  // ── 10. Store checkout_url; also updates provider from 'sandbox' → 'flutterwave' ─
  const { error: updateErr } = await svc.rpc('service_set_payment_checkout_url', {
    p_payment_id:   pay.id,
    p_checkout_url: flwLink,
    p_provider:     'flutterwave',
  });
  if (updateErr) {
    console.error(JSON.stringify({ event: 'flw_store_url_failed', code: updateErr.code, payment_id: pay.id }));
    // Don't fail — the link is live; the row will be corrected on webhook.
  }

  return json({
    ok:           true,
    checkout_url: flwLink,
    payment_id:   pay.id,
    tx_ref:       txRef,
    amount_minor: pay.amount_minor,
    purpose:      pay.purpose,
    sandbox,
  }, 200, request);
});

function descriptionForPurpose(purpose: string): string {
  switch (purpose) {
    case 'booking':
    case 'booking_fee':        return 'Service booking';
    case 'inspection_fee':
    case 'inspection_balance': return 'Inspection fee';
    case 'job_balance':
    case 'service_payment':    return 'Job balance';
    case 'milestone':          return 'Milestone payment';
    case 'buyer_starter':      return 'Starter pass — 30 days';
    case 'vendor_pro':         return 'Vendor Pro — 30 days';
    case 'credit_topup':       return 'Credit top-up';
    case 'plan':               return 'Plan purchase';
    default:                   return 'AskAlert payment';
  }
}
