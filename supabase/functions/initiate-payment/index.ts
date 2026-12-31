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
 *   5a. One tap opens the page: a second tap in the same moment waits and gets the same page (service_payment_link_start)
 *   5b. An older page of this payment is checked and closed first (_shared/payment-links.ts). Paid, or no answer: no new page
 *   6. POST /v3/payments with an end time → get link, store via service_set_payment_checkout_url
 *      which also updates provider from 'sandbox' → 'flutterwave'
 *
 * Money rule: amount_minor is in kobo (integer). ONE conversion here: kobo / 100 = Naira.
 * Security: never log PII, never log secret key values, never trust user-supplied amounts.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';
import { publicSiteUrl } from '../_shared/auth-email/confirmation-url.ts';
import { clearOldLinks, closeUnusedPage, LINK_ANSWER, linkEnd, openPage, type LinkDeps, type LinkRow } from '../_shared/payment-links.ts';
import { notePayerCard } from '../_shared/plug-card.ts';

function json(data: unknown, status = 200, req?: Request): Response {
  return jsonCors(data, status, req);
}

/** Convert kobo integer to Naira float for Flutterwave (major-unit currency). */
function koboToNaira(kobo: number): number {
  return Math.round(kobo) / 100;
}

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
  // P129D fields
  pay_number: string | null;
  breakdown_snapshot: Record<string, unknown> | null;
  expires_at: string | null;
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
  let body: { payment_id?: string; method_group?: string } = {};
  try {
    body = (await request.json()) as { payment_id?: string; method_group?: string };
  } catch {
    return json({ code: 'invalid_json' }, 400, request);
  }

  const paymentId = typeof body.payment_id === 'string' ? body.payment_id.trim() : '';
  if (!paymentId) {
    return json({ code: 'payment_id_required' }, 400, request);
  }
  const methodGroup = body.method_group === 'international' ? 'international' : 'local';

  // ── 3. Load payment row (service role — bypasses RLS) ─────────────────────
  // Use select('*') to avoid PostgREST schema-cache errors (42703) when new
  // columns have been added by a recent migration and the cache hasn't reloaded.
  const { data: payRow, error: payErr } = await svc
    .from('payments')
    .select('*')
    .eq('id', paymentId)
    .maybeSingle();

  if (payErr) {
    console.error(JSON.stringify({
      event: 'payment_lookup_failed',
      payment_id: paymentId,
      pg_code: payErr.code,
      pg_message: payErr.message,
      hint: payErr.hint,
      details: payErr.details,
    }));
    return json({ code: 'payment_lookup_failed', message: 'Payment record could not be loaded.' }, 500, request);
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

  if (!['pending', 'pending_payment', 'processing', 'failed'].includes(pay.status)) {
    return json({
      ok: false,
      code: 'payment_not_pending',
      status: pay.status,
      checkout_url: pay.checkout_url,
    }, 409, request);
  }

  // ── 5. Load provider settings ─────────────────────────────────────────────
  const { data: settings } = await svc
    .from('payment_provider_settings')
    .select('sandbox, redirect_base_url')
    .eq('id', 'default')
    .maybeSingle();

  const sandbox     = settings?.sandbox ?? true;
  const redirectBase = publicSiteUrl(settings?.redirect_base_url ?? undefined);
  // P129D: all invoices return to the checkout page; legacy rows fall back to old path
  const redirectUrl  = pay.pay_number
    ? `${redirectBase}/checkout/?id=${encodeURIComponent(pay.id)}`
    : `${redirectBase}/app/payment/return/?payment=${encodeURIComponent(pay.id)}`;

  // ── 5a. The amount to charge: the price plus the processing fee for the chosen method group. ──
  // The RPC runs with the user's JWT so ownership and expiry checks run under auth.uid().
  const userJwt = request.headers.get('authorization') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? serviceKey;
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: userJwt } },
  });
  const { data: attempt, error: attemptErr } = await userClient.rpc(
    'prepare_payment_charge', { p_payment_id: paymentId, p_group: methodGroup },
  );
  if (attemptErr) {
    const code = attemptErr.message?.includes('invoice_expired') ? 'invoice_expired'
               : attemptErr.message?.includes('invoice_not_payable') ? 'payment_not_pending'
               : 'payment_lookup_failed';
    return json({ code, message: attemptErr.message }, code === 'payment_not_pending' ? 409 : 500, request);
  }
  const a = attempt as Record<string, unknown>;
  const attemptId = a.attempt_id as string;
  const chargeMinor = Number(a.charge_minor);
  // An Ivy Club order paid in dollars (switch club_dollar_payments, test mode only): whole cents from the database.
  const usdCents = a.currency === 'USD' ? Number(a.charge_usd_cents) : 0;
  const paymentOptions = Array.isArray(a.payment_options) ? (a.payment_options as string[]) : [];
  if (a.idempotent && a.checkout_url) {
    return json({ ok: true, checkout_url: a.checkout_url, payment_id: paymentId,
      tx_ref: a.tx_ref, idempotent: true }, 200, request);
  }
  pay.tx_ref = a.tx_ref as string;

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

  // ── 7a. Only one tap opens the page. Another one in the same moment gets that page. ──────────
  const links: LinkDeps = {
    fetch, key: flwKey,
    rpc: (name, args) => svc.rpc(name, args),
    log: (fields) => console.log(JSON.stringify(fields)),
    confirmed: (ref, data) => notePayerCard((name, args) => svc.rpc(name, args), ref, data),
  };
  for (let turn = 0; ; turn += 1) {
    const { data: start, error: startErr } = await svc.rpc('service_payment_link_start', { p_attempt_id: attemptId });
    const s = (start ?? {}) as { state?: string; checkout_url?: string; status?: string };
    if (startErr) return json({ code: 'payment_lookup_failed' }, 500, request);
    if (s.state === 'go') break;
    if (s.state === 'ready') return json({ ok: true, checkout_url: s.checkout_url, payment_id: paymentId, tx_ref: a.tx_ref, idempotent: true }, 200, request);
    if (s.state === 'closed') return json({ code: 'payment_not_pending', status: s.status }, 409, request);
    if (turn >= 11) return json({ code: LINK_ANSWER.opening.code }, LINK_ANSWER.opening.http, request);
    await new Promise((done) => setTimeout(done, 1000));
  }
  const giveUp = () => svc.rpc('service_payment_link_opened', { p_attempt_id: attemptId, p_checkout_url: null, p_ends_at: null });

  // ── 7b. An older page of this payment must not be paid as well. ───────────────────────────────
  const { data: older, error: olderErr } = await svc.from('payment_attempts').select('id, tx_ref, checkout_url')
    .eq('payment_id', paymentId).neq('id', attemptId).is('link_closed_at', null).neq('status', 'completed').not('checkout_url', 'is', null);
  const cleared = olderErr ? 'unreachable' : await clearOldLinks(links, paymentId, (older ?? []) as LinkRow[]);
  if (cleared !== 'clear') {
    await giveUp();
    return json({ code: LINK_ANSWER[cleared].code }, LINK_ANSWER[cleared].http, request);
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
    amount: usdCents ? usdCents / 100 : koboToNaira(chargeMinor),
    currency: usdCents ? 'USD' : pay.currency,
    ...(paymentOptions.length ? { payment_options: paymentOptions.join(',') } : {}),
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

  const opened = await openPage(links, flwPayload, linkEnd(new Date(), pay.expires_at));
  if (!opened.link) {
    console.error(JSON.stringify({ event: 'flw_create_payment_failed', http_status: opened.http, payment_id: pay.id, purpose: pay.purpose }));
    await giveUp();
    return json({ code: 'flutterwave_error', message: 'Flutterwave could not start the payment.' }, 502, request);
  }
  const flwLink = opened.link;

  // ── 10. Store checkout_url on the attempt ─────────────────────────────────
  // A page we could not write down, or one for a payment that closed meanwhile, is not given to the buyer.
  const { data: stillOpen, error: storeErr } = await svc.rpc('service_payment_link_opened', {
    p_attempt_id: attemptId, p_checkout_url: flwLink, p_ends_at: opened.endsAt,
  });
  if (storeErr || stillOpen !== true) {
    await closeUnusedPage(links, flwLink);
    if (storeErr) await giveUp();
    return json({ code: storeErr ? 'payment_lookup_failed' : 'payment_not_pending' }, storeErr ? 500 : 409, request);
  }
  // Invoices from before payment numbers also keep the link and provider on the payment itself.
  if (!pay.pay_number) {
    const { error: updateErr } = await svc.rpc('service_set_payment_checkout_url', {
      p_payment_id: pay.id,
      p_checkout_url: flwLink,
      p_provider: 'flutterwave',
    });
    // Not fatal: the link is live and the webhook corrects the row.
    if (updateErr) console.error(JSON.stringify({ event: 'flw_store_url_failed', code: updateErr.code, payment_id: pay.id }));
  }

  return json({
    ok:           true,
    checkout_url: flwLink,
    payment_id:   pay.id,
    tx_ref:       txRef,
    amount_minor: chargeMinor,
    purpose:      pay.purpose,
    sandbox,
  }, 200, request);
});

function descriptionForPurpose(purpose: string): string {
  switch (purpose) {
    case 'booking':
    case 'booking_fee':        return 'Service booking';
    case 'inspection_fee':     return 'Inspection fee';
    case 'inspection_balance':
    case 'job_balance':        return 'Job balance';
    case 'service_payment':    return 'Service payment';
    case 'change_order':       return 'Extra work';
    case 'milestone':          return 'Milestone payment';
    case 'buyer_starter':      return 'Starter pass — 30 days';
    case 'vendor_pro':         return 'Vendor Pro — 30 days';
    case 'credit_topup':       return 'Credit top-up';
    case 'club_order':         return 'Ivy Club order';
    case 'plan':               return 'Plan purchase';
    default:                   return 'AskAlert payment';
  }
}
