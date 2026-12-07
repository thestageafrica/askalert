import type { AskAlertSupabase } from '@askalert/db';
import { webBrowserClient } from '../supabase-browser';

// Delegates to the single shared GoTrueClient from supabase-browser so only
// one createClient() call ever runs in the browser. This eliminates the
// "Multiple GoTrueClient instances detected" console warning.
export function authClient(): AskAlertSupabase | null {
  return webBrowserClient();
}

export function authRedirectTo(path = '/auth/callback/'): string {
  const base =
    typeof window !== 'undefined'
      ? window.location.origin
      : process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') || 'http://localhost:3000';
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}
