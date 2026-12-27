import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { tokenClaims } from './second-step.ts';
import { sendAccountMail } from './account-mail-send.ts';
import type { PasswordDeps } from './account-password.ts';
import { checkPassword, rpc, serviceClient, sleep, throttleBegin, throttleSuccess } from './account-env.ts';

export function passwordDeps(admin: SupabaseClient): PasswordDeps {
  return {
    hasPassword: (id) => rpc<boolean>(admin, 'account_has_password', { p_user_id: id }),
    owner: async (id) => (await rpc<{ email?: string; phone?: string } | null>(admin, 'account_password_context', { p_user_id: id })) ?? {},
    checkPassword,
    grant: async (id, accessToken) => {
      const session = tokenClaims(accessToken).session_id;
      if (session) await rpc<null>(admin, 'second_step_grant', { p_user_id: id, p_session_id: session, p_method: 'password_change' });
    },
    throttleBegin: (key) => throttleBegin(admin, [key], true),
    throttleSuccess: async (key) => {
      await throttleSuccess(admin, [key]);
    },
    setPassword: async (id, password) => !(await admin.auth.admin.updateUserById(id, { password })).error,
    passwordSession: async (email, password) => {
      const { data, error } = await serviceClient().auth.signInWithPassword({ email, password });
      return error || !data.session ? null : { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
    },
    signOut: async (token, scope) => {
      const { error } = await admin.auth.admin.signOut(token, scope);
      if (error) throw new Error('sign_out_failed');
    },
    mail: sendAccountMail,
    sleep,
  };
}
