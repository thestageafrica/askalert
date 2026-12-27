/**
 * Shared user-auth helper for browser-called AskAlert Edge Functions.
 *
 * Policy:
 * - verify_jwt = false in config.toml (preflights carry no token; ES256 user tokens
 *   are rejected by the HS256 gateway check even when verify_jwt = true).
 * - Every browser-called function verifies the user JWT here via auth.getUser(token).
 *   The token is passed explicitly — a session-less client cannot infer it.
 * - Missing/invalid token → 401 with a typed code (no_token | invalid_token).
 * - Wrong role/ownership → 403, handled by the caller.
 * - Every response always carries CORS headers (via jsonCors from cors.ts).
 *
 * Usage:
 *   const auth = await verifyUser(request);
 *   if (!auth.ok) return auth.response;
 *   // auth.userId and auth.email are now safe to use
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { jsonCors } from './cors.ts';
import { secondStepState, staffStepOk, tokenClaims, type FactorUser, type SecondStepState } from './second-step.ts';

export type UserAuth =
  | { ok: true; userId: string; email: string; token: string; sessionId: string | null; user: FactorUser }
  | { ok: false; response: Response };

/**
 * Verify the bearer JWT and return the authenticated Supabase user.
 * Returns a ready-to-send Response (with CORS headers) on any failure.
 */
async function serviceRpc<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false } });
  const { data } = await admin.rpc(name, args);
  return data as T | null;
}

/** What the database says this session still owes. A failed lookup owes a code: never let through by mistake. */
export const sessionState = (user: FactorUser, token: string): Promise<SecondStepState> =>
  secondStepState(user, token, async (id, session, aal, password) =>
    (await serviceRpc<SecondStepState>('second_step_state', { p_user_id: id, p_session_id: session, p_aal: aal, p_password: password })) ?? { ok: false, need: 'code' });

export const secondStepOk = async (user: FactorUser, token: string): Promise<boolean> => (await sessionState(user, token)).ok;

/** Staff functions call this as well as checking the role. */
export const staffPassed = (auth: { user: FactorUser; token: string }) =>
  staffStepOk(auth.user, auth.token, async (id, session, aal) =>
    (await serviceRpc<boolean>('staff_step_ok', { p_user_id: id, p_session_id: session, p_aal: aal })) === true);

/**
 * `allowFirstStep` is only for the function that asks for the second step: everywhere else an account with
 * two-factor must already have passed it.
 */
export async function verifyUser(request: Request, options: { allowFirstStep?: boolean } = {}): Promise<UserAuth> {
  const authHeader = request.headers.get('authorization') ?? '';

  if (!authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      response: jsonCors(
        { code: 'no_token', message: 'No authorisation token.' },
        401,
        request,
      ),
    };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return {
      ok: false,
      response: jsonCors(
        { code: 'no_token', message: 'No authorisation token.' },
        401,
        request,
      ),
    };
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey =
    Deno.env.get('SUPABASE_ANON_KEY') ??
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ??
    '';

  if (!supabaseUrl || !anonKey) {
    return {
      ok: false,
      response: jsonCors({ code: 'server_misconfigured' }, 500, request),
    };
  }

  // Pass token explicitly — session-less client cannot infer it from storage.
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await userClient.auth.getUser(token);

  if (error || !data?.user?.id) {
    return {
      ok: false,
      response: jsonCors(
        { code: 'invalid_token', message: 'Token is invalid or expired.' },
        401,
        request,
      ),
    };
  }

  if (!options.allowFirstStep && !(await secondStepOk(data.user, token))) {
    return { ok: false, response: jsonCors({ code: 'second_step_required' }, 403, request) };
  }

  return {
    ok: true,
    token,
    sessionId: tokenClaims(token).session_id ?? null,
    user: data.user,
    userId: data.user.id,
    email: data.user.email ?? `${data.user.id}@askalert.internal`,
  };
}
