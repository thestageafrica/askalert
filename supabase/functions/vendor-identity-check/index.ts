/**
 * Vendor identity check (Prompts 71 and 76). Called by a signed-in vendor during sign-up, before
 * they submit. With the switch on, the server will not accept a submit until this is finished.
 *
 * Auth note: `verify_jwt = false` in `supabase/config.toml` because Supabase projects with ES256
 * asymmetric JWTs reject valid tokens at the gateway when `verify_jwt = true`. This function
 * validates every request itself via `client.auth.getUser(token)`, enforces strict CORS allowlist,
 * caps body size, enforces per-user rate/cost caps, checks BytID environment vs key prefix, and
 * respects the super-admin kill switch.
 *
 * Two actions, both in the request body:
 * - { "action": "start", "consentVersion"?: "2026-12-v1" } creates a BytID liveness session.
 * - { "action": "check" } runs the face match once liveness has passed and stores the verdict.
 *
 * The rules live in packages/db/src/identity-check-run.ts and are bundled into
 * identity-bundle.js (node scripts/bundle-vendor-identity.mjs).
 *
 * Never log names, ID numbers, photos, provider bodies, liveness URLs, tokens or file paths here.
 * Log only structured error codes and profile/session IDs.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  bytidLivenessSession,
  bytidLivenessStatus,
  identityActionSchema,
  runVendorIdentityCheck,
  startVendorLivenessCheck,
  validateBytidEnvironment,
} from './identity-bundle.js';
import { secondStepOk } from '../_shared/second-step.ts';
import { sessionPassed } from '../_shared/auth.ts';

type LivenessStatus = 'pending' | 'passed' | 'failed' | 'expired' | 'unknown';
type LivenessStartCall =
  | { ok: true; sessionId: string; url: string }
  | { ok: false; reason: 'http_error' | 'rejected' | 'network_error' | 'timeout' | 'bad_response' };
type FaceMatchCall =
  | { ok: true; body: unknown }
  | { ok: false; reason: 'http_error' | 'rejected' | 'network_error' | 'timeout' };

/** Profile statuses where the vendor is still editing. The face check runs in these. */
const EDITABLE_STATUSES = ['draft', 'needs_info', 'rejected'];

const MAX_BODY_BYTES = 4096;
const BYTID_TIMEOUT_MS = 20_000;
const DEFAULT_BYTID_URL = 'https://api.bytid.com/v1';
const DEFAULT_VENDOR_ORIGIN = 'https://www.askalert.com';
const APEX_VENDOR_ORIGIN = 'https://askalert.com';
const LOCAL_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:3100'];
const ONBOARDING_PATH = '/vendor/onboarding/?identity=done';

function vendorOrigin(): string {
  return (Deno.env.get('VENDOR_APP_ORIGIN') ?? DEFAULT_VENDOR_ORIGIN).trim();
}

function allowedOrigin(req?: Request): string {
  const configured = vendorOrigin();
  const reqOrigin = req?.headers.get('Origin')?.trim() ?? '';
  if (
    reqOrigin &&
    (reqOrigin === configured ||
      reqOrigin === DEFAULT_VENDOR_ORIGIN ||
      reqOrigin === APEX_VENDOR_ORIGIN ||
      LOCAL_ORIGINS.includes(reqOrigin))
  ) {
    return reqOrigin;
  }
  return configured;
}

function corsHeaders(req?: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': allowedOrigin(req),
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, x-supabase-api-version, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function json(body: Record<string, unknown>, status = 200, req?: Request): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  });
}

function bearer(req: Request): string | null {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return token || null;
}

function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'TimeoutError';
}

function logCode(code: string, meta?: { vendorProfileId?: string; env?: string; status?: number }) {
  console.warn(
    JSON.stringify({
      fn: 'vendor-identity-check',
      code,
      ...(meta?.vendorProfileId ? { vendor_profile_id: meta.vendorProfileId } : {}),
      ...(meta?.env ? { env: meta.env } : {}),
      ...(typeof meta?.status === 'number' ? { status: meta.status } : {}),
    }),
  );
}

async function readJsonBody(req: Request): Promise<{ ok: true; value: unknown } | { ok: false; code: 'body_too_large' | 'bad_request' }> {
  const contentLength = Number(req.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return { ok: false, code: 'body_too_large' };
  }
  const raw = await req.text().catch(() => '');
  if (raw.length > MAX_BODY_BYTES) {
    return { ok: false, code: 'body_too_large' };
  }
  if (!raw.trim()) {
    return { ok: false, code: 'bad_request' };
  }
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, code: 'bad_request' };
  }
}

Deno.serve(async (req) => {
  const reply = (body: Record<string, unknown>, status = 200) => json(body, status, req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return reply({ error: 'method_not_allowed' }, 405);
  }

  const token = bearer(req);
  if (!token) {
    return reply({ error: 'not_signed_in' }, 401);
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim();
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  const bytidKey = (Deno.env.get('BYTID_API_KEY') ?? '').trim();
  const bytidUrl = (Deno.env.get('BYTID_BASE_URL') ?? DEFAULT_BYTID_URL).trim();

  if (!supabaseUrl || !serviceKey) {
    logCode('config_missing');
    return reply({ error: 'config_missing' }, 503);
  }

  const envCheck = validateBytidEnvironment(Deno.env.get('BYTID_ENV'), bytidKey);
  if (!envCheck.ok) {
    logCode(envCheck.code);
    return reply({ error: envCheck.code }, 503);
  }
  const bytidEnv = envCheck.environment;

  const bodyRead = await readJsonBody(req);
  if (!bodyRead.ok) {
    return reply({ error: bodyRead.code }, bodyRead.code === 'body_too_large' ? 413 : 400);
  }

  const parsedAction = identityActionSchema.safeParse(bodyRead.value);
  if (!parsedAction.success) {
    return reply({ error: 'bad_request' }, 400);
  }

  const client = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data: userData, error: userError } = await client.auth.getUser(token);
  if (userError || !userData.user) {
    return reply({ error: 'not_signed_in' }, 401);
  }
  if (!(await secondStepOk(userData.user, token, sessionPassed))) {
    return reply({ error: 'second_step_required' }, 403);
  }

  const { data: profile, error: profileError } = await client
    .from('vendor_profiles')
    .select('id, status')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (profileError) {
    logCode('lookup_failed');
    return reply({ error: 'unknown' }, 500);
  }
  if (!profile) {
    return reply({ error: 'no_profile' }, 404);
  }
  // The face check is part of sign-up and must be finished before submit. So it runs while the
  // profile is still being edited. Once it is with our team, there is nothing left to check.
  if (!EDITABLE_STATUSES.includes(String(profile.status))) {
    return reply({ error: 'not_ready' }, 409);
  }

  const vendorProfileId = String(profile.id);
  const redirectUrl = `${allowedOrigin(req)}${ONBOARDING_PATH}`;

  const deps = {
    async state(id: string) {
      const { data, error } = await client.rpc('vendor_identity_state', { p_vendor_profile_id: id });
      if (error) throw new Error('state_failed');
      const row = Array.isArray(data) ? data[0] : null;
      if (!row) throw new Error('state_failed');
      return {
        status: String(row.identity_check_status),
        mismatches: Number(row.mismatches),
        hasIdNumber: row.has_id_number === true,
      };
    },

    async checkEnabled() {
      const { data, error } = await client
        .from('app_settings')
        .select('value')
        .eq('key', 'verification.identity_check_enabled')
        .maybeSingle();
      if (error) throw new Error('settings_lookup_failed');
      const value = data?.value as { enabled?: unknown } | null | undefined;
      return value?.enabled === true;
    },

    async killSwitchEnabled() {
      const { data, error } = await client
        .from('app_settings')
        .select('value')
        .eq('key', 'verification.identity_kill_switch')
        .maybeSingle();
      if (error) return false;
      const value = data?.value as { enabled?: unknown } | null | undefined;
      return value?.enabled === true;
    },

    async quota(id: string) {
      const { data, error } = await client.rpc('vendor_identity_quota', { p_vendor_profile_id: id });
      if (error) throw new Error('quota_failed');
      const row = Array.isArray(data) ? data[0] : null;
      return {
        hourCount: Number(row?.hour_count ?? 0),
        dayCount: Number(row?.day_count ?? 0),
        lifetimeCount: Number(row?.lifetime_count ?? 0),
      };
    },

    async loadInputs(id: string) {
      const { data, error } = await client.rpc('vendor_identity_check_inputs', {
        p_vendor_profile_id: id,
      });
      if (error) {
        // A missing ID number or liveness session means "not ready yet", not a failure.
        if (error.message.includes('no_identity_number') || error.message.includes('no_liveness_session')) {
          return null;
        }
        throw new Error('inputs_failed');
      }
      const row = Array.isArray(data) ? data[0] : null;
      if (!row) return null;
      const kind = String(row.kind);
      if (kind !== 'nin' && kind !== 'bvn') return null;
      return {
        kind,
        idNumber: String(row.id_number),
        livenessSessionId: String(row.liveness_session_id),
      };
    },

    async createLiveness(request: { reference: string; redirectUrl: string }): Promise<LivenessStartCall> {
      try {
        const res = await fetch(`${bytidUrl}/liveness/sessions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bytidKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ reference: request.reference, redirect_url: request.redirectUrl }),
          signal: AbortSignal.timeout(BYTID_TIMEOUT_MS),
        });
        if (!res.ok) {
          logCode('bytid_liveness_start_http_error', { vendorProfileId, env: bytidEnv, status: res.status });
          if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
            return { ok: false as const, reason: 'rejected' as const };
          }
          return { ok: false as const, reason: 'http_error' as const };
        }
        const session = bytidLivenessSession(await res.json());
        if (!session) {
          logCode('bytid_liveness_bad_response', { vendorProfileId, env: bytidEnv });
          return { ok: false as const, reason: 'bad_response' as const };
        }
        return { ok: true as const, sessionId: session.sessionId, url: session.url };
      } catch (error) {
        const reason = isTimeout(error) ? ('timeout' as const) : ('network_error' as const);
        logCode(`bytid_liveness_${reason}`, { vendorProfileId, env: bytidEnv });
        return { ok: false as const, reason };
      }
    },

    async livenessStatus(sessionId: string): Promise<LivenessStatus> {
      try {
        const res = await fetch(`${bytidUrl}/liveness/sessions/${encodeURIComponent(sessionId)}`, {
          headers: { Authorization: `Bearer ${bytidKey}` },
          signal: AbortSignal.timeout(BYTID_TIMEOUT_MS),
        });
        if (!res.ok) {
          logCode('bytid_liveness_status_http_error', { vendorProfileId, env: bytidEnv, status: res.status });
          return 'unknown';
        }
        return bytidLivenessStatus(await res.json());
      } catch {
        logCode('bytid_liveness_status_network_error', { vendorProfileId, env: bytidEnv });
        return 'unknown';
      }
    },

    async recordLivenessSession(
      id: string,
      sessionId: string,
      meta?: { reference: string; consentVersion?: string },
    ) {
      const { error } = await client.rpc('record_identity_check_start', {
        p_user_id: userData.user.id,
        p_vendor_profile_id: id,
        p_environment: bytidEnv,
        p_session_id: sessionId,
        p_reference: meta?.reference ?? `vendor-${id}`,
        p_consent_version: meta?.consentVersion ?? null,
      });
      if (error) throw new Error('liveness_record_failed');
    },

    async faceMatch(request: { path: string; body: Record<string, unknown> }): Promise<FaceMatchCall> {
      try {
        const res = await fetch(`${bytidUrl}${request.path}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bytidKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(request.body),
          signal: AbortSignal.timeout(BYTID_TIMEOUT_MS),
        });
        if (!res.ok) {
          logCode('bytid_face_match_http_error', { vendorProfileId, env: bytidEnv, status: res.status });
          if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
            return { ok: false as const, reason: 'rejected' as const };
          }
          return { ok: false as const, reason: 'http_error' as const };
        }
        return { ok: true as const, body: await res.json() };
      } catch (error) {
        const reason = isTimeout(error) ? ('timeout' as const) : ('network_error' as const);
        logCode(`bytid_face_match_${reason}`, { vendorProfileId, env: bytidEnv });
        return { ok: false as const, reason };
      }
    },

    async recordVerdict(
      id: string,
      verdict: string,
      meta?: { sessionId?: string; scoreData?: Record<string, number>; errorCode?: string },
    ) {
      const checkStatus =
        verdict === 'matched' ? 'passed' : verdict === 'mismatch' ? 'failed' : 'error';
      const { data, error } = await client.rpc('record_identity_check_outcome', {
        p_vendor_profile_id: id,
        p_environment: bytidEnv,
        p_result: verdict,
        p_session_id: meta?.sessionId ?? null,
        p_check_status: checkStatus,
        p_score_data: meta?.scoreData ?? {},
        p_error_code: meta?.errorCode ?? null,
      });
      if (error) throw new Error('record_failed');
      // The database returns how many face mismatches this vendor has had so far.
      return typeof data === 'number' ? data : 0;
    },

    newReference(id: string) {
      return `vendor-${id}-${crypto.randomUUID()}`;
    },
  };

  try {
    if (parsedAction.data.action === 'start') {
      const started = await startVendorLivenessCheck(
        deps,
        vendorProfileId,
        redirectUrl,
        parsedAction.data.consentVersion,
      );
      if (started.result === 'started') {
        return reply({ result: 'started', url: started.url });
      }
      if (started.result === 'rate_limited') {
        logCode('rate_limited', { vendorProfileId, env: bytidEnv });
        return reply({ error: 'rate_limited' }, 429);
      }
      if (started.result === 'cost_cap_reached') {
        logCode('cost_cap_reached', { vendorProfileId, env: bytidEnv });
        return reply({ error: 'cost_cap_reached' }, 429);
      }
      if (started.result === 'provider_rejected') {
        return reply({ error: 'provider_rejected' }, 502);
      }
      if (started.result === 'provider_unavailable') {
        return reply({ error: 'provider_unavailable' }, 502);
      }
      // skipped, manual (kill switch), already_matched, retries_used or no_inputs.
      return reply({ result: started.result });
    }

    const outcome = await runVendorIdentityCheck(deps, vendorProfileId);
    return reply({ result: outcome.result });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'unknown';
    logCode(code, { vendorProfileId, env: bytidEnv });
    return reply({ error: 'unknown' }, 500);
  }
});
