import {
  isSupabaseEnabled,
  publicSupabaseEnv,
  tryCreateAuthBrowserClient,
  type AskAlertSupabase,
} from '@askalert/db';

/**
 * Literal `process.env.NEXT_PUBLIC_*` reads so Next static export inlines them.
 */
export function adminSupabaseEnv() {
  return publicSupabaseEnv({
    useSupabase: process.env.NEXT_PUBLIC_USE_SUPABASE,
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
}

export function adminSupabaseEnabled(): boolean {
  return isSupabaseEnabled(adminSupabaseEnv());
}

/** Single auth-aware client so Live WhatsApp / RLS queries share the signed-in session. */
let authClient: AskAlertSupabase | null | undefined;

/**
 * Browser client for admin data access. Persists and refreshes the session
 * (same storage as AdminAuthProvider). Do not use the non-auth client here —
 * tables like conversation_state deny anon SELECT.
 */
export function adminBrowserClient(): AskAlertSupabase | null {
  if (authClient !== undefined) return authClient;
  authClient = tryCreateAuthBrowserClient(adminSupabaseEnv());
  return authClient;
}
