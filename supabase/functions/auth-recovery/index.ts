/**
 * auth-recovery: { action: "forgot", identifier }, { action: "reset", token, password } and
 * { action: "cancel_reset", token } (the link in a two-factor reset email). Open to signed-out visitors. Logs hold the function name, outcome and duration only.
 */
import { preflight, jsonCors } from '../_shared/cors.ts';
import { forgotPassword, resetPassword, type RecoveryDeps } from '../_shared/account-recovery.ts';
import { passwordDeps } from '../_shared/account-password-env.ts';
import { sendAccountMail } from '../_shared/account-mail-send.ts';
import { clientIp, hashValue, logOutcome, rpc, serviceClient, throttleBegin, verifyTurnstile } from '../_shared/account-env.ts';

declare const EdgeRuntime: { waitUntil: (work: Promise<unknown>) => void };

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, req);
  const started = Date.now();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ip = clientIp(req);
  try {
    const admin = serviceClient();
    const shared = passwordDeps(admin);
    const deps: RecoveryDeps = {
      verifyCaptcha: (token) => verifyTurnstile(token, ip),
      throttleBegin: (keys, captchaOk) => throttleBegin(admin, keys, captchaOk),
      emailForPhone: (phone) => rpc<string | null>(admin, 'account_email_for_phone', { p_phone: phone }),
      newToken: () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join(''),
      issueLink: async (email, token) => rpc<boolean>(admin, 'password_reset_issue', { p_email: email, p_token_hash: await hashValue(token) }),
      linkOwner: async (token) => rpc<{ email?: string; phone?: string } | null>(admin, 'password_reset_peek', { p_token_hash: await hashValue(token) }),
      consumeLink: async (token) => rpc<{ id: string; email: string } | null>(admin, 'password_reset_consume', { p_token_hash: await hashValue(token) }),
      // Opening the emailed link also proves the address.
      setPassword: async (id, password) => !(await admin.auth.admin.updateUserById(id, { password, email_confirm: true })).error,
      passwordSession: shared.passwordSession,
      signOut: shared.signOut,
      mail: sendAccountMail,
      later: (work) => EdgeRuntime.waitUntil(work),
    };
    const action = text(body.action, 16);
    const reply =
      action === 'forgot'
        ? await forgotPassword(deps, { identifier: text(body.identifier, 320), captchaToken: text(body.captcha_token, 4096), device: text(body.device, 64), ip })
        : action === 'reset'
          ? await resetPassword(deps, text(body.token, 128), text(body.password, 200))
          : action === 'cancel_reset'
            ? { ok: await rpc<boolean>(admin, 'mfa_reset_cancel', { p_cancel_hash: await hashValue(text(body.token, 128)) }) }
            : { ok: false, code: 'unknown_action' };
    logOutcome('auth-recovery', reply.ok ? 'ok' : (reply.code ?? 'refused'), started);
    return jsonCors(reply, 200, req);
  } catch {
    logOutcome('auth-recovery', 'error', started);
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
