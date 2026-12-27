/** The platform calls behind two-factor. Nothing here logs a value: codes and tokens pass straight through. */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import type { MfaDeps } from './account-mfa.ts';
import { sendAccountMail } from './account-mail-send.ts';
import { checkPassword, hashValue, rpc, throttleSuccess } from './account-env.ts';

/** `token` is the caller's own, so the platform checks the code against their own authenticator. */
export function mfaDeps(admin: SupabaseClient, token: string): MfaDeps {
  const auth = async (path: string, body: unknown): Promise<Record<string, unknown> | null> => {
    const res = await fetch(`${Deno.env.get('SUPABASE_URL') ?? ''}/auth/v1${path}`, {
      method: 'POST',
      headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
  };
  return {
    throttleBegin: async (key) => rpc<boolean>(admin, 'mfa_throttle_begin', { p_key_hash: await hashValue(key) }),
    throttleSuccess: async (key) => {
      await throttleSuccess(admin, [key]);
    },
    verifyCode: async (factorId, code) => {
      const id = encodeURIComponent(factorId);
      const challenge = await auth(`/factors/${id}/challenge`, {});
      if (!challenge) return null;
      const session = await auth(`/factors/${id}/verify`, { challenge_id: challenge.id, code });
      const { access_token, refresh_token } = (session ?? {}) as { access_token?: string; refresh_token?: string };
      return access_token && refresh_token ? { access_token, refresh_token } : null;
    },
    hasPassword: (id) => rpc<boolean>(admin, 'account_has_password', { p_user_id: id }),
    checkPassword,
    consumeEmailCode: async (id, code) => rpc<boolean>(admin, 'account_code_consume', { p_user_id: id, p_code_hash: await hashValue(`${id}:${code}`) }),
    removeFactors: async (id) => {
      const listed = await admin.auth.admin.mfa.listFactors({ userId: id });
      if (listed.error) return false;
      for (const factor of listed.data.factors) {
        if ((await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: id })).error) return false;
      }
      return true;
    },
    mail: sendAccountMail,
    whatsappNotice: async (id, on) => {
      await admin.rpc('account_two_factor_notice', { p_user_id: id, p_on: on });
    },
  };
}
