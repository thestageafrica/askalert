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
import { preflight, jsonCors } from '../_shared/cors.ts';
import { staffPassed, verifyUser } from '../_shared/auth.ts';

const ADMIN_ROLES = new Set(['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']);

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

  // ── Authentication — shared verifyUser helper ───────────────────────────
  const auth = await verifyUser(request);
  if (!auth.ok) return auth.response;
  if (!(await staffPassed(auth))) return jsonCors({ code: 'second_step_required' }, 403, request);
  const { userId } = auth;

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return jsonCors({ code: 'server_misconfigured' }, 500, request);
  }

  // ── Admin role check via user_roles table ──────────────────────────────
  // is_admin() uses the same table: user_roles where status = 'active'.
  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: roleRow } = await svc
    .from('user_roles')
    .select('role')
    .eq('user_id', userId)
    .in('role', [...ADMIN_ROLES])
    .eq('status', 'active')
    .maybeSingle();
  if (!roleRow) {
    return jsonCors({ error: 'not_admin', message: 'User does not have admin access.' }, 403, request);
  }

  // ── Build config status ─────────────────────────────────────────────────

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
