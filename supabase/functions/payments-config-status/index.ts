/**
 * payments-config-status: admin-only health check for Flutterwave configuration.
 * Returns booleans and prefix-class only — never prints key values.
 *
 * Authentication: requires the Supabase service role key in Authorization header
 * (admin app sends it via NEXT_PUBLIC_SUPABASE_ANON_KEY + admin session, or
 * the admin backend calls it with the service role key directly).
 *
 * Response shape:
 *   flw_secret_present: boolean
 *   flw_key_mode: 'test' | 'live' | 'unknown'
 *   flw_key_name_read: the env name that supplied the key (never the value)
 *   webhook_hash_present: boolean
 *   sandbox_mode: boolean (from payment_provider_settings)
 *   mode_key_mismatch: boolean (sandbox=true but live key, or vice versa)
 *   reachability_status: number | null (HTTP status from a harmless FLW GET)
 *   reachability_ok: boolean
 *   instructions: string[] — plain-English fix for each red item
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function keyMode(key: string): 'test' | 'live' | 'unknown' {
  if (key.startsWith('FLWSECK_TEST-')) return 'test';
  if (key.startsWith('FLWSECK-')) return 'live';
  return 'unknown';
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const authHeader = request.headers.get('authorization') ?? '';

  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'server_misconfigured' }, 500);
  }

  // Admin-only: must present the service role key or a valid admin JWT.
  // We verify by checking the user's role with the user client.
  if (!authHeader.startsWith('Bearer ')) {
    return json({ error: 'unauthorized' }, 401);
  }
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? serviceKey;
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { authorization: authHeader } },
  });
  const { data: userData } = await userClient.auth.getUser();
  const role = (userData?.user?.app_metadata as Record<string, unknown> | undefined)?.role as string | undefined;
  const isServiceRole = authHeader === `Bearer ${serviceKey}`;
  if (!isServiceRole && !role?.startsWith('admin')) {
    return json({ error: 'forbidden' }, 403);
  }

  // ── Check FLW secrets ───────────────────────────────────────────────────
  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Load sandbox flag from DB.
  const { data: settings } = await svc
    .from('payment_provider_settings')
    .select('sandbox, redirect_base_url')
    .eq('id', 'default')
    .maybeSingle();

  const sandboxMode = settings?.sandbox ?? true;

  // Pick key the same way initiate-payment does.
  const testKey = Deno.env.get('FLW_SECRET_KEY_TEST') ?? '';
  const liveKey = Deno.env.get('FLW_SECRET_KEY') ?? '';
  const flwKey = sandboxMode ? (testKey || liveKey) : liveKey;
  const flwKeyName = sandboxMode
    ? (testKey ? 'FLW_SECRET_KEY_TEST' : liveKey ? 'FLW_SECRET_KEY' : 'none')
    : (liveKey ? 'FLW_SECRET_KEY' : 'none');
  const flwSecretPresent = !!flwKey;
  const flwKeyModeVal: 'test' | 'live' | 'unknown' = flwKey ? keyMode(flwKey) : 'unknown';
  const webhookHashPresent = !!(Deno.env.get('FLW_SECRET_HASH') ?? '');

  // Mode mismatch: sandbox=true but live key, or sandbox=false but test key.
  const modeMismatch = flwKey
    ? (sandboxMode && flwKeyModeVal === 'live') || (!sandboxMode && flwKeyModeVal === 'test')
    : false;

  // ── Reachability: GET /v3/banks/NG (harmless, no side effects) ───────────
  let reachabilityStatus: number | null = null;
  let reachabilityOk = false;
  if (flwKey) {
    try {
      const r = await fetch('https://api.flutterwave.com/v3/banks/NG', {
        headers: { Authorization: `Bearer ${flwKey}` },
        signal: AbortSignal.timeout(8000),
      });
      reachabilityStatus = r.status;
      reachabilityOk = r.status === 200;
    } catch {
      reachabilityStatus = null;
      reachabilityOk = false;
    }
  }

  // ── Build instructions for red items ─────────────────────────────────────
  const instructions: string[] = [];
  if (!flwSecretPresent) {
    instructions.push(
      `Add ${sandboxMode ? 'FLW_SECRET_KEY_TEST' : 'FLW_SECRET_KEY'} in Supabase Dashboard → ` +
      'Edge Functions → Secrets (or via: supabase secrets set FLW_SECRET_KEY=<value>)',
    );
  }
  if (modeMismatch) {
    instructions.push(
      `Key mode (${flwKeyModeVal}) does not match sandbox setting (${sandboxMode ? 'on' : 'off'}). ` +
      `${sandboxMode ? 'Set FLW_SECRET_KEY_TEST to a FLWSECK_TEST- key.' : 'Set FLW_SECRET_KEY to a live FLWSECK- key (not TEST).'}`,
    );
  }
  if (!webhookHashPresent) {
    instructions.push(
      'Add FLW_SECRET_HASH in Cloudflare Worker secrets (wrangler secret put FLW_SECRET_HASH). ' +
      'Get the value from Flutterwave Dashboard → Settings → Webhooks → Secret hash.',
    );
  }
  if (flwSecretPresent && !reachabilityOk) {
    instructions.push(
      `Flutterwave API returned HTTP ${reachabilityStatus ?? 'timeout'}. ` +
      'Check that the key is valid and not revoked in the Flutterwave dashboard.',
    );
  }

  return json({
    flw_secret_present: flwSecretPresent,
    flw_key_mode: flwKeyModeVal,
    flw_key_name_read: flwKeyName,
    webhook_hash_present: webhookHashPresent,
    sandbox_mode: sandboxMode,
    mode_key_mismatch: modeMismatch,
    reachability_status: reachabilityStatus,
    reachability_ok: reachabilityOk,
    instructions,
    checked_at: new Date().toISOString(),
  });
});
