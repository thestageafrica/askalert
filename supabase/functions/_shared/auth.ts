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

export type UserAuth =
  | { ok: true; userId: string; email: string }
  | { ok: false; response: Response };

/**
 * Verify the bearer JWT and return the authenticated Supabase user.
 * Returns a ready-to-send Response (with CORS headers) on any failure.
 */
export async function verifyUser(request: Request): Promise<UserAuth> {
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

  return {
    ok: true,
    userId: data.user.id,
    email: data.user.email ?? `${data.user.id}@askalert.internal`,
  };
}
