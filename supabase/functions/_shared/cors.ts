/**
 * Shared CORS helper for browser-called AskAlert Edge Functions.
 *
 * Rules:
 * - Never use '*' for authenticated calls (Supabase auth headers need explicit origin).
 * - Reflect the requesting origin only if it is on the allowlist.
 * - OPTIONS preflights must return 204 (no body) so the gateway does not reject them.
 * - Every response — including 400, 401, 403, 500 — must carry these headers so errors
 *   are readable in the browser and not swallowed as opaque CORS failures.
 *
 * Usage in a function:
 *   import { corsHeaders, preflight, jsonCors } from '../_shared/cors.ts';
 *
 *   Deno.serve((req) => {
 *     if (req.method === 'OPTIONS') return preflight(req);
 *     // ... work ...
 *     return jsonCors({ ok: true }, 200, req);
 *   });
 */

const ALLOWED_ORIGINS: ReadonlySet<string> = new Set([
  'https://admin.askalert.com',
  'https://askalert.com',
  'https://www.askalert.com',
  // Local dev
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
]);

/** Returns the request origin if allowlisted, else the primary admin origin. */
export function allowedOrigin(req?: Request): string {
  const origin = req?.headers.get('origin')?.trim() ?? '';
  return origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://admin.askalert.com';
}

/** CORS headers to include on every response. */
export function corsHeaders(req?: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': allowedOrigin(req),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/** Respond to an OPTIONS preflight with 204 + CORS headers. */
export function preflight(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

/** JSON response with CORS headers on every status code. */
export function jsonCors(data: unknown, status = 200, req?: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(req), 'content-type': 'application/json' },
  });
}
