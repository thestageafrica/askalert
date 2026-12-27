/** The inbound side of "LOGIN 123456": the database decides; a blocked sign-in is emailed to the owner. */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { hashValue, rpc } from '../_shared/account-env.ts';
import { sendAccountMail } from '../_shared/account-mail-send.ts';

export function signInHook(admin: SupabaseClient) {
  return {
    code: async (code: string, phoneE164: string, wamid: string) =>
      rpc<{ result: string; browser?: string; os?: string; place?: string | null }>(admin, 'wa_login_code', {
        p_code_hash: await hashValue(`wa_code:${code}`),
        p_phone: phoneE164,
        p_phone_hash: await hashValue(`wa_sender:${phoneE164}`),
        p_wamid: wamid,
      }),
    reply: async (phoneE164: string, allow: boolean, wamid: string) => {
      const out = await rpc<{ result: string; user_id?: string }>(admin, 'wa_login_reply', { p_phone: phoneE164, p_allow: allow, p_wamid: wamid });
      if (out.result === 'blocked' && out.user_id) {
        const { data } = await admin.auth.admin.getUserById(out.user_id);
        if (data.user?.email) await sendAccountMail(data.user.email, 'signin_blocked', {});
      }
      return { result: out.result };
    },
    block: (phoneE164: string) => rpc<boolean>(admin, 'wa_block', { p_phone: phoneE164 }),
  };
}
