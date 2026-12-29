import { adminBrowserClient } from './supabase-browser';

/** A current authenticator code, so an approval is made by the person holding the phone now. */
export async function enterCode(code: string): Promise<boolean> {
  const sb = adminBrowserClient();
  if (!sb) return false;
  const { data } = await sb.auth.mfa.listFactors();
  const factor = data?.totp.find((f) => f.status === 'verified');
  if (!factor) return false;
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  return !error;
}
