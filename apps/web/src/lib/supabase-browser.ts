import {
  isSupabaseEnabled,
  publicSupabaseEnv,
  tryCreateAuthBrowserClient,
  type AskAlertSupabase,
} from '@askalert/db';
import { listeningFetch } from './auth/paused-events';

/**
 * Literal `process.env.NEXT_PUBLIC_*` reads so Next static export inlines them.
 */
export function webSupabaseEnv() {
  return publicSupabaseEnv({
    useSupabase: process.env.NEXT_PUBLIC_USE_SUPABASE,
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
}

export function webSupabaseEnabled(): boolean {
  return isSupabaseEnabled(webSupabaseEnv());
}

// Single shared GoTrueClient instance for the whole app. Session-aware so all
// RPC calls carry the signed-in user JWT, eliminating 401 on authenticated RPCs.
let _sharedClient: AskAlertSupabase | null | undefined;

export function webBrowserClient(): AskAlertSupabase | null {
  if (_sharedClient !== undefined) return _sharedClient;
  _sharedClient = tryCreateAuthBrowserClient(webSupabaseEnv(), typeof window === 'undefined' ? undefined : listeningFetch);
  return _sharedClient;
}
