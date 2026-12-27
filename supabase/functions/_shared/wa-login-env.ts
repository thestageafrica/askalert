import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { hashValue, rpc, serviceClient } from './account-env.ts';
import { sixDigits } from './account-mfa-env.ts';
import type { WaClaim, WaDeps } from './wa-login.ts';

export const waDeps = (admin: SupabaseClient): WaDeps => ({
  hash: hashValue,
  newCode: sixDigits,
  newAttempt: () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join(''),
  start: (args) => rpc<'ok' | 'limited' | 'collision'>(admin, 'wa_login_start', args),
  claim: (hash, take) => rpc<WaClaim>(admin, 'wa_login_claim', { p_attempt_hash: hash, p_take: take }),
});

/**
 * A session for an account whose owner has just proved it on WhatsApp: a one-time sign-in link made and opened on the
 * server, never sent. It is not a password session, and an account with two-factor still owes its code. An account
 * whose email was never confirmed gets none, so this cannot confirm it.
 */
export async function sessionFor(admin: SupabaseClient, userId: string): Promise<{ access_token: string; refresh_token: string } | null> {
  const { data } = await admin.auth.admin.getUserById(userId);
  if (!data.user?.email || !data.user.email_confirmed_at) return null;
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email: data.user.email });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || !tokenHash) return null;
  const opened = await serviceClient().auth.verifyOtp({ type: 'email', token_hash: tokenHash });
  const session = opened.data.session;
  return session ? { access_token: session.access_token, refresh_token: session.refresh_token } : null;
}
