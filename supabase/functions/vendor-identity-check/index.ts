/**
 * Vendor identity check (Prompt 71). Called by a signed-in vendor during sign-up, before they
 * submit. With the switch on, the server will not accept a submit until this is finished.
 *
 * Two actions, both in the request body:
 * - { "action": "start" }  creates a Bytid liveness session and returns its hosted URL.
 * - { "action": "check" }  runs the face match once liveness has passed, and stores the verdict.
 *
 * The rules live in packages/db/src/identity-check-run.ts and are bundled into
 * identity-bundle.js (node scripts/bundle-vendor-identity.mjs).
 *
 * Never log names, ID numbers, photos, provider bodies, liveness URLs or file paths here.
 * The only things returned to the browser are the result word and, for start, the hosted URL.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import {
  bytidLivenessSession,
  bytidLivenessStatus,
  identityActionSchema,
  runVendorIdentityCheck,
  startVendorLivenessCheck,
} from './identity-bundle.js';

type LivenessStatus = 'pending' | 'passed' | 'failed' | 'expired' | 'unknown';
type LivenessStartCall =
  | { ok: true; sessionId: string; url: string }
  | { ok: false; reason: 'http_error' | 'network_error' | 'timeout' | 'bad_response' };
type FaceMatchCall =
  | { ok: true; body: unknown }
  | { ok: false; reason: 'http_error' | 'network_error' | 'timeout' };

/** Profile statuses where the vendor is still editing. The face check runs in these. */
const EDITABLE_STATUSES = ['draft', 'needs_info', 'rejected'];

const BYTID_TIMEOUT_MS = 20_000;
const DEFAULT_BYTID_URL = 'https://api.bytid.com/v1';
const DEFAULT_VENDOR_ORIGIN = 'https://www.askalert.com';
const APEX_VENDOR_ORIGIN = 'https://askalert.com';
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
      reqOrigin === APEX_VENDOR_ORIGIN)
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

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const bytidKey = (Deno.env.get('BYTID_API_KEY') ?? '').trim();
  const bytidUrl = (Deno.env.get('BYTID_BASE_URL') ?? DEFAULT_BYTID_URL).trim();
  if (!supabaseUrl || !serviceKey || !bytidKey) {
    return reply({ error: 'not_configured' }, 503);
  }

  const parsedAction = identityActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsedAction.success) {
    return reply({ error: 'bad_request' }, 400);
  }

  const client = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data: userData, error: userError } = await client.auth.getUser(token);
  if (userError || !userData.user) {
    return reply({ error: 'not_signed_in' }, 401);
  }

  const { data: profile, error: profileError } = await client
    .from('vendor_profiles')
    .select('id, status')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (profileError) {
    return reply({ error: 'lookup_failed' }, 500);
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
        if (!res.ok) return { ok: false as const, reason: 'http_error' as const };
        const session = bytidLivenessSession(await res.json());
        if (!session) return { ok: false as const, reason: 'bad_response' as const };
        return { ok: true as const, sessionId: session.sessionId, url: session.url };
      } catch (error) {
        return { ok: false as const, reason: isTimeout(error) ? ('timeout' as const) : ('network_error' as const) };
      }
    },

    async livenessStatus(sessionId: string): Promise<LivenessStatus> {
      try {
        const res = await fetch(`${bytidUrl}/liveness/sessions/${encodeURIComponent(sessionId)}`, {
          headers: { Authorization: `Bearer ${bytidKey}` },
          signal: AbortSignal.timeout(BYTID_TIMEOUT_MS),
        });
        if (!res.ok) return 'unknown';
        return bytidLivenessStatus(await res.json());
      } catch {
        return 'unknown';
      }
    },

    async recordLivenessSession(id: string, sessionId: string) {
      const { error } = await client.rpc('record_vendor_identity_liveness', {
        p_vendor_profile_id: id,
        p_session_id: sessionId,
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
        if (!res.ok) return { ok: false as const, reason: 'http_error' as const };
        return { ok: true as const, body: await res.json() };
      } catch (error) {
        return { ok: false as const, reason: isTimeout(error) ? ('timeout' as const) : ('network_error' as const) };
      }
    },

    async recordVerdict(id: string, verdict: string) {
      const { data, error } = await client.rpc('record_vendor_identity_check', {
        p_vendor_profile_id: id,
        p_result: verdict,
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
      const started = await startVendorLivenessCheck(deps, vendorProfileId, redirectUrl);
      if (started.result === 'started') {
        return reply({ result: 'started', url: started.url });
      }
      if (started.result === 'provider_unavailable') {
        return reply({ error: 'provider_unavailable' }, 502);
      }
      // skipped, already_matched, retries_used or no_inputs: nothing was started or charged.
      return reply({ result: started.result });
    }

    const outcome = await runVendorIdentityCheck(deps, vendorProfileId);
    return reply({ result: outcome.result });
  } catch {
    // The message is deliberately generic. Details stay out of logs.
    return reply({ error: 'check_failed' }, 500);
  }
});
