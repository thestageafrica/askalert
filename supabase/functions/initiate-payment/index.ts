/**
 * initiate-payment: creates a Flutterwave hosted checkout link for a pending payment.
 *
 * Called by the web app after creating a payment row (via buyer_initiate_booking_payment
 * or buyer_initiate_plan_payment). The client POSTs with { payment_id }, this function
 * calls the Flutterwave Standard checkout API, stores the link in the payments row,
 * and returns { checkout_url, payment_id, tx_ref }.
 *
 * Money rule: amount is in kobo in the DB; Flutterwave expects Naira. ONE conversion.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const ALLOWED_ORIGINS = new Set([
  'https://askalert.com',
  'https://www.askalert.com',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
]);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin')?.trim() ?? '';
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://askalert.com';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function json(data: unknown, status = 200, req?: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(req ?? new Request('https://askalert.com')), 'content-type': 'application/json' },
  });
}

/** Convert kobo integer to Naira float for Flutterwave (which takes major units). */
function koboCentsToNaira(kobo: number): number {
  return Math.round(kobo) / 100;
}

type FlwPaymentResponse = {
  status: string;
  message: string;
  data?: { link?: string };
};

type PaymentRow = {
  id: string;
  tx_ref: string;
  amount_minor: number;
  currency: string;
  purpose: string;
  status: string;
  checkout_url: string | null;
  meta: Record<string, unknown>;
  buyer_user_id: string;
  booking_id: string | null;
};

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(request) });
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405, request);
  }

  // ── Auth ──────────────────────────────────────────────────────────────
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const authHeader = request.headers.get('authorization');

  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'server_misconfigured' }, 500, request);
  }
  if (!authHeader?.startsWith('Bearer ')) {
    return json({ error: 'unauthorized' }, 401, request);
  }

  // Verify the user JWT and get their info.
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? serviceKey;
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { authorization: authHeader } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData?.user?.id) {
    return json({ error: 'unauthorized' }, 401, request);
  }

  const userId = userData.user.id;
  const userEmail = userData.user.email ?? `${userId}@askalert.internal`;

  // Service client for DB writes.
  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── Parse body ────────────────────────────────────────────────────────
  let body: { payment_id?: string } = {};
  try {
    body = (await request.json()) as { payment_id?: string };
  } catch {
    return json({ error: 'invalid_json' }, 400, request);
  }

  const paymentId = typeof body.payment_id === 'string' ? body.payment_id.trim() : '';
  if (!paymentId) {
    return json({ error: 'payment_id_required' }, 400, request);
  }

  // ── Load payment row ──────────────────────────────────────────────────
  const { data: payRow, error: payErr } = await svc
    .from('payments')
    .select('id, tx_ref, amount_minor, currency, purpose, status, checkout_url, meta, buyer_user_id, booking_id')
    .eq('id', paymentId)
    .maybeSingle();

  if (payErr || !payRow) {
    return json({ error: 'payment_not_found' }, 404, request);
  }

  const pay = payRow as PaymentRow;

  // Ownership check.
  if (pay.buyer_user_id !== userId) {
    return json({ error: 'not_authorised' }, 403, request);
  }

  if (pay.status !== 'pending') {
    // Already paid or failed: return existing state.
    return json({
      ok: false,
      error: 'payment_not_pending',
      status: pay.status,
      checkout_url: pay.checkout_url,
    }, 200, request);
  }

  // If checkout_url is already set, return it (idempotent).
  if (pay.checkout_url) {
    return json({
      ok: true,
      checkout_url: pay.checkout_url,
      payment_id: pay.id,
      tx_ref: pay.tx_ref,
      idempotent: true,
    }, 200, request);
  }

  // ── Load provider settings ────────────────────────────────────────────
  const { data: settings } = await svc
    .from('payment_provider_settings')
    .select('sandbox, redirect_base_url')
    .eq('id', 'default')
    .maybeSingle();

  const sandbox = settings?.sandbox ?? true;
  const redirectBase = (settings?.redirect_base_url ?? 'https://askalert.com').replace(/\/$/, '');
  const redirectUrl = `${redirectBase}/app/payment/return/?payment=${encodeURIComponent(pay.id)}`;

  // ── Call Flutterwave Standard checkout ────────────────────────────────
  const flwKey = sandbox
    ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
    : (Deno.env.get('FLW_SECRET_KEY') ?? '');

  if (!flwKey) {
    // Log server-side reason (no PII — key name only).
    const expectedName = sandbox ? 'FLW_SECRET_KEY_TEST (or FLW_SECRET_KEY)' : 'FLW_SECRET_KEY';
    console.error(JSON.stringify({
      event: 'flw_key_missing',
      expected_secret: expectedName,
      sandbox,
      action: 'Add the secret in Supabase Dashboard > Edge Functions > Secrets',
    }));
    // Fire admin alert (event 20) — best-effort, don't fail if notify errors.
    try {
      await svc.rpc('notify_admins', {
        p_event_key: 'admin.ops_alert',
        p_params: { message: 'FLW payment key missing', detail: expectedName, sandbox },
        p_deep_link: '/provider-settings/',
        p_dedupe_key: `flw_key_missing:${sandbox ? 'test' : 'live'}`,
      });
    } catch { /* best-effort */ }
    return json({ error: 'payments_not_configured' }, 503, request);
  }

  const logoUrl = Deno.env.get('EMAIL_LOGO_URL') ?? 'https://www.askalert.com/brand/askalert-logo-email.png';
  const siteUrl = 'https://askalert.com';

  const flwPayload = {
    tx_ref: pay.tx_ref,
    amount: koboCentsToNaira(pay.amount_minor),
    currency: pay.currency,
    redirect_url: redirectUrl,
    customer: {
      email: userEmail,
      name: 'AskAlert user',
    },
    meta: {
      payment_id: pay.id,
      purpose: pay.purpose,
      sandbox,
    },
    customizations: {
      title: 'AskAlert',
      description: descriptionForPurpose(pay.purpose),
      logo: logoUrl,
    },
  };

  let flwLink: string;
  try {
    const flwBase = sandbox
      ? 'https://api.flutterwave.com/v3'
      : 'https://api.flutterwave.com/v3';
    const res = await fetch(`${flwBase}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${flwKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(flwPayload),
    });

    const flwJson = (await res.json()) as FlwPaymentResponse;

    if (!res.ok || flwJson.status !== 'success' || !flwJson.data?.link) {
      console.error(JSON.stringify({ event: 'flw_create_payment_failed', status: flwJson.status, message: flwJson.message }));
      return json({ error: 'flw_checkout_creation_failed', detail: flwJson.message }, 502, request);
    }

    flwLink = flwJson.data.link;
  } catch (err) {
    console.error(JSON.stringify({ event: 'flw_create_payment_error', msg: err instanceof Error ? err.message : 'unknown' }));
    return json({ error: 'flw_request_failed' }, 502, request);
  }

  // ── Store checkout_url in payments row ────────────────────────────────
  const { error: updateErr } = await svc.rpc('service_set_payment_checkout_url', {
    p_payment_id:   pay.id,
    p_checkout_url: flwLink,
    p_provider:     'flutterwave',
  });

  if (updateErr) {
    // Log but don't fail: the link is still usable.
    console.error(JSON.stringify({ event: 'flw_store_url_failed', code: updateErr.code }));
  }

  return json({
    ok: true,
    checkout_url: flwLink,
    payment_id: pay.id,
    tx_ref: pay.tx_ref,
    amount_minor: pay.amount_minor,
    sandbox,
  }, 200, request);
});

function descriptionForPurpose(purpose: string): string {
  switch (purpose) {
    case 'booking':       return 'Service booking';
    case 'inspection_fee': return 'Inspection fee';
    case 'job_balance':   return 'Job balance';
    case 'buyer_starter': return 'Starter pass — 30 days';
    case 'vendor_pro':    return 'Vendor Pro — 30 days';
    case 'credit_topup':  return 'Credit top-up';
    default:              return 'AskAlert payment';
  }
}
