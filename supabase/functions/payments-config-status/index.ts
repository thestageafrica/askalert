/**
 * payments-config-status: admin-only Flutterwave configuration health check.
 *
 * verify_jwt = false in config.toml — the gateway cannot verify ES256 user tokens,
 * so we authenticate inside by calling auth.getUser() and checking for an admin role
 * in app_metadata. Non-admins get 403, unauthenticated requests get 401.
 *
 * Returns booleans and prefix-class only — never prints key values or personal data.
 *
 * CORS: preflight OPTIONS → 204 with allowlisted origin; every response carries CORS
 * headers so browser errors are readable, not swallowed as opaque CORS failures.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, preflight, jsonCors } from '../_shared/cors.ts';

const ADMIN_ROLES = new Set(['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);

function keyMode(key: string): 'test' | 'live' | 'unknown' {
  if (key.startsWith('FLWSECK_TEST-')) return 'test';
  if (key.startsWith('FLWSECK-')) return 'live';
  return 'unknown';
}

Deno.serve(async (request: Request) => {
  // Preflight — must return 204 immediately, no auth check.
  if (request.method === 'OPTIONS') return preflight(request);

  if (request.method !== 'GET' && request.method !== 'POST') {
    return jsonCors({ error: 'method_not_allowed' }, 405, request);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? serviceKey;

  if (!supabaseUrl || !serviceKey) {
    return jsonCors({ error: 'server_misconfigured' }, 500, request);
  }

  // ── Authentication ──────────────────────────────────────────────────────
  const authHeader = request.headers.get('authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonCors({ error: 'unauthorized' }, 401, request);
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return jsonCors({ error: 'unauthorized' }, 401, request);
  }

  // Verify JWT and get user. Use anonKey so ES256 user tokens are accepted.
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { authorization: authHeader } },
  });
  const { data: userData, error: authErr } = await userClient.auth.getUser();
  if (authErr || !userData?.user?.id) {
    return jsonCors({ error: 'unauthorized' }, 401, request);
  }

  // ── Admin role check ────────────────────────────────────────────────────
  // Role is in app_metadata (set by admin migrations via auth.users update).
  const appMeta = userData.user.app_metadata as Record<string, unknown> | undefined;
  const role = typeof appMeta?.role === 'string' ? appMeta.role : '';
  if (!ADMIN_ROLES.has(role)) {
    // Fallback: check admin_users table (some accounts set via DB, not app_metadata).
    const svcCheck = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: adminRow } = await svcCheck
      .from('admin_users')
      .select('role')
      .eq('user_id', userData.user.id)
      .maybeSingle();
    const dbRole = typeof (adminRow as { role?: string } | null)?.role === 'string'
      ? (adminRow as { role: string }).role
      : '';
    if (!ADMIN_ROLES.has(dbRole)) {
      return jsonCors({ error: 'forbidden' }, 403, request);
    }
  }

  // ── Build config status ─────────────────────────────────────────────────
  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: settings } = await svc
    .from('payment_provider_settings')
    .select('sandbox, redirect_base_url')
    .eq('id', 'default')
    .maybeSingle();

  const sandboxMode: boolean = settings?.sandbox ?? true;

  const testKey = Deno.env.get('FLW_SECRET_KEY_TEST') ?? '';
  const liveKey = Deno.env.get('FLW_SECRET_KEY') ?? '';
  const flwKey = sandboxMode ? (testKey || liveKey) : liveKey;
  const flwKeyName = sandboxMode
    ? (testKey ? 'FLW_SECRET_KEY_TEST' : liveKey ? 'FLW_SECRET_KEY' : 'none')
    : (liveKey ? 'FLW_SECRET_KEY' : 'none');
  const flwSecretPresent = !!flwKey;
  const flwKeyModeVal: 'test' | 'live' | 'unknown' = flwKey ? keyMode(flwKey) : 'unknown';
  const webhookHashPresent = !!(Deno.env.get('FLW_SECRET_HASH') ?? '');

  const modeMismatch = flwKey
    ? (sandboxMode && flwKeyModeVal === 'live') || (!sandboxMode && flwKeyModeVal === 'test')
    : false;

  // ── Reachability: GET /v3/banks/NG (no side effects) ──────────────────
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

  // ── Instructions for red items ─────────────────────────────────────────
  const instructions: string[] = [];
  if (!flwSecretPresent) {
    instructions.push(
      `Add ${sandboxMode ? 'FLW_SECRET_KEY_TEST' : 'FLW_SECRET_KEY'} in Supabase Dashboard → ` +
      'Edge Functions → Secrets (or: supabase secrets set FLW_SECRET_KEY_TEST=<value>)',
    );
  }
  if (modeMismatch) {
    instructions.push(
      `Key mode (${flwKeyModeVal}) does not match sandbox setting (${sandboxMode ? 'on' : 'off'}). ` +
      (sandboxMode
        ? 'Set FLW_SECRET_KEY_TEST to a FLWSECK_TEST- key.'
        : 'Set FLW_SECRET_KEY to a live FLWSECK- key (not TEST).'),
    );
  }
  if (!webhookHashPresent) {
    instructions.push(
      'Add FLW_SECRET_HASH in Cloudflare Worker secrets: wrangler secret put FLW_SECRET_HASH ' +
      '(from Flutterwave Dashboard → Settings → Webhooks → Secret hash)',
    );
  }
  if (flwSecretPresent && !reachabilityOk) {
    instructions.push(
      `Flutterwave API returned HTTP ${reachabilityStatus ?? 'timeout/unreachable'}. ` +
      'Check that the key is valid and not revoked in the Flutterwave dashboard.',
    );
  }

  return jsonCors({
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
  }, 200, request);
});
