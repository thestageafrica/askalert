/** The platform calls behind two-factor. Nothing here logs a value: codes and tokens pass straight through. */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import type { MfaDeps } from './account-mfa.ts';
import type { ResetDeps } from './account-mfa-reset.ts';
import { makeRecoveryCodes, normaliseRecoveryCode } from './recovery-codes.ts';
import { tokenClaims } from './second-step.ts';
import type { CodeDeps } from './account-second-code.ts';
import { sendAccountMail } from './account-mail-send.ts';
import { checkPassword, hashValue, rpc, throttleSuccess } from './account-env.ts';

/** `token` is the caller's own, so the platform checks the code against their own authenticator. */
export function mfaDeps(admin: SupabaseClient, token: string, mayEnrol: () => Promise<boolean> = async () => false): MfaDeps {
  const auth = async (path: string, body: unknown): Promise<Record<string, unknown> | null> => {
    const res = await fetch(`${Deno.env.get('SUPABASE_URL') ?? ''}/auth/v1${path}`, {
      method: 'POST',
      headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
  };
  const codeHash = (salt: string, code: string) => hashValue(`recovery:${salt}:${code}`);
  return {
    mayEnrol,
    approveFactor: async (id, factorId) => {
      await rpc<null>(admin, 'mfa_approve_factor', { p_user_id: id, p_factor_id: factorId });
    },
    newRecoveryCodes: async (id) => {
      const codes = makeRecoveryCodes();
      const salt = crypto.randomUUID();
      const hashes = await Promise.all(codes.map((code) => codeHash(salt, normaliseRecoveryCode(code))));
      await rpc<null>(admin, 'mfa_recovery_replace', { p_user_id: id, p_salt: salt, p_hashes: hashes });
      return codes;
    },
    useRecoveryCode: async (id, code) => {
      const salt = await rpc<string | null>(admin, 'mfa_recovery_salt', { p_user_id: id });
      if (!salt) return false;
      return rpc<boolean>(admin, 'mfa_recovery_use', { p_user_id: id, p_code_hash: await codeHash(salt, code), p_session_id: tokenClaims(token).session_id ?? null });
    },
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
      await rpc<null>(admin, 'mfa_clear', { p_user_id: id });
      return true;
    },
    mail: sendAccountMail,
    whatsappNotice: async (id, on) => {
      await admin.rpc('account_two_factor_notice', { p_user_id: id, p_on: on });
    },
  };
}

export function resetDeps(admin: SupabaseClient, mfa: MfaDeps): ResetDeps {
  return {
    request: (actor, account, reason, note, cancelHash) =>
      rpc(admin, 'mfa_reset_request', { p_actor: actor, p_user_id: account, p_reason: reason, p_identity_note: note || null, p_cancel_hash: cancelHash }),
    skip: (actor, id) => rpc(admin, 'mfa_reset_skip_delay', { p_actor: actor, p_id: id }),
    takeDue: (id) => rpc<boolean>(admin, 'mfa_reset_take_due', { p_user_id: id }),
    removeFactors: mfa.removeFactors,
    mail: sendAccountMail,
    whatsappNotice: async (id) => {
      await admin.rpc('account_two_factor_reset_notice', { p_user_id: id });
    },
    newToken: () => crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, ''),
    hash: hashValue,
  };
}

export const sixDigits = (): string => String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0');

export function codeDeps(admin: SupabaseClient, sessionId: string | null): CodeDeps {
  const hash = (id: string, code: string) => hashValue(`code:${id}:${code}`);
  return {
    issue: async (id, code) => rpc<boolean>(admin, 'login_code_issue', { p_user_id: id, p_code_hash: await hash(id, code) }),
    consume: async (id, code) => rpc<boolean>(admin, 'login_code_consume', { p_user_id: id, p_code_hash: await hash(id, code), p_session_id: sessionId }),
    throttleBegin: async (key) => rpc<boolean>(admin, 'mfa_throttle_begin', { p_key_hash: await hashValue(key) }),
    throttleSuccess: async (key) => {
      await throttleSuccess(admin, [key]);
    },
    mail: sendAccountMail,
    newCode: sixDigits,
  };
}
