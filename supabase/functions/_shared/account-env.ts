/** Platform calls shared by the account and sign-in functions. Nothing here logs a value. */
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import type { Throttle } from './account-security.ts';

const env = (name: string) => Deno.env.get(name) ?? '';

/** Service role: GoTrue skips its own CAPTCHA for it, so the functions check Turnstile themselves. Server only. */
export function serviceClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function hashValue(value: string): Promise<string> {
  const secret = env('AUTH_HASH_SECRET') || env('PHONE_HASH_SECRET');
  if (!secret) throw new Error('hash_secret_missing');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function rpc<T>(client: SupabaseClient, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error(`rpc_${name}`);
  return data as T;
}

/** `shared` keys (a network address) get the generous hourly limit instead of the eight-failure lock. */
export const throttleBegin = async (client: SupabaseClient, keys: string[], captchaOk = false, shared: string[] = []) =>
  rpc<Throttle>(client, 'auth_throttle_begin', {
    p_keys: await Promise.all(keys.map(hashValue)),
    p_captcha_ok: captchaOk,
    p_shared: await Promise.all(shared.map(hashValue)),
  });

export const throttleSuccess = async (client: SupabaseClient, clear: string[], refund: string[] = []) =>
  rpc<null>(client, 'auth_throttle_success', {
    p_clear: await Promise.all(clear.map(hashValue)),
    p_refund: await Promise.all(refund.map(hashValue)),
  });

/** A password check that leaves no session behind. */
export async function checkPassword(email: string, password: string): Promise<boolean> {
  const client = serviceClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) return false;
  await client.auth.admin.signOut(data.session.access_token, 'local');
  return true;
}

/** One line per call: the function, what happened and how long it took. */
export function logOutcome(fn: string, outcome: string, started: number): void {
  console.log(JSON.stringify({ fn, outcome, ms: Date.now() - started }));
}

/** False when the secret is not set, so three failures then lock the person out until the quiet quarter hour. */
export async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  const secret = env('TURNSTILE_SECRET_KEY');
  if (!secret) return false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(5000),
    });
    return ((await res.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}

export const clientIp = (req: Request): string =>
  req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
