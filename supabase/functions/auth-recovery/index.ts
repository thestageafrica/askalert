/**
 * auth-recovery: { action: "forgot", identifier }, { action: "reset", token, password } and
 * { action: "cancel_reset", token } (the link in a two-factor reset email), and { action: "wa_start" | "wa_check" | "wa_reset" }
 * to sign in, or reset a password, by WhatsApp. Open to signed-out visitors. Logs hold the function name, outcome and duration only.
 */
import { preflight, jsonCors } from '../_shared/cors.ts';
import { forgotPassword, resetPassword, type RecoveryDeps } from '../_shared/account-recovery.ts';
import { passwordDeps } from '../_shared/account-password-env.ts';
import { sendAccountMail } from '../_shared/account-mail-send.ts';
import { deviceLabels, tellOfNewDevice, type Visit } from '../_shared/account-second-code.ts';
import { useRecovery } from '../_shared/account-mfa.ts';
import { codeDeps, mfaDeps } from '../_shared/account-mfa-env.ts';
import { checkWaLogin, resetByWhatsApp, roughPlace, startWaLogin, type WaResetDeps } from '../_shared/wa-login.ts';
import { sessionFor, waDeps } from '../_shared/wa-login-env.ts';
import { noteSecurity, securityBlocked } from '../_shared/security.ts';
import { clientIp, hashValue, logOutcome, rpc, serviceClient, throttleBegin, verifyTurnstile } from '../_shared/account-env.ts';

declare const EdgeRuntime: { waitUntil: (work: Promise<unknown>) => void };

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, req);
  const started = Date.now();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ip = clientIp(req);
  const admin = serviceClient();
  try {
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
    const from = text(body.device, 64);
    if (action !== 'wa_check' && action !== 'cancel_reset' && (await securityBlocked(admin, req, { device: from }))) {
      logOutcome('auth-recovery', 'blocked', started);
      return jsonCors({ ok: false, code: 'blocked' }, 200, req);
    }
    if (action === 'forgot' || action === 'wa_start') await noteSecurity(admin, req, action === 'forgot' || text(body.purpose, 16) === 'recovery' ? 'reset' : 'code', { device: from });
    const labels = deviceLabels(req.headers.get('user-agent') ?? '');
    const emailOf = async (id: string) => (await admin.auth.admin.getUserById(id)).data.user?.email ?? null;
    const resetDeps: WaResetDeps = {
      ...waDeps(admin),
      owner: shared.owner,
      factor: async (id) => {
        const factors = (await admin.auth.admin.getUserById(id)).data.user?.factors ?? [];
        const unapproved = await rpc<string[]>(admin, 'mfa_unapproved_factors', { p_user_id: id });
        return factors.find((f) => f.status === 'verified' && !unapproved.includes(f.id))?.id ?? null;
      },
      // Checked with a throwaway session made here, which the reset then ends with all the others.
      secondFactor: async (id, factorId, code) => {
        const temporary = await sessionFor(admin, id);
        const email = await emailOf(id);
        if (!temporary || !email) return { ok: false, code: 'failed' };
        const mfa = mfaDeps(admin, temporary.access_token);
        if (!/^\d{6}$/.test(code)) return useRecovery(mfa, { id, email }, code);
        if (!(await mfa.throttleBegin(`mfa:${id}`))) return { ok: false, code: 'locked' };
        if (!(await mfa.verifyCode(factorId, code))) return { ok: false, code: 'wrong_code' };
        await mfa.throttleSuccess(`mfa:${id}`);
        return { ok: true };
      },
      setPassword: deps.setPassword,
      done: async (id) => {
        await rpc<null>(admin, 'wa_recovery_done', { p_user_id: id });
      },
      mail: async (id) => {
        const email = await emailOf(id);
        if (email) await sendAccountMail(email, 'password_changed');
      },
    };
    /** Signing in with WhatsApp: an allowed attempt is exchanged for a session, once. */
    const checkSignIn = async () => {
      // A reset attempt is only looked at here: it is spent when the new password is saved.
      const peek = await checkWaLogin(waDeps(admin), text(body.attempt, 64), () => true, false);
      if (peek.status === 'allowed' && peek.purpose === 'recovery' && peek.user_id) {
        return { ok: true, status: 'allowed', need_code: Boolean(await resetDeps.factor(peek.user_id)) };
      }
      const claim = await checkWaLogin(waDeps(admin), text(body.attempt, 64), (seen) => seen.purpose === 'signin');
      if (claim.status !== 'allowed' || !claim.user_id) return { ok: true, status: claim.status };
      if (await securityBlocked(admin, req, { device: from, user: claim.user_id })) return { ok: false, code: 'blocked' };
      const session = await sessionFor(admin, claim.user_id);
      if (!session) return { ok: false, code: 'failed' };
      const device = text(body.device, 64);
      if (device) {
        const seen = await rpc<Visit>(admin, 'device_visit', {
          p_user_id: claim.user_id, p_hash: await hashValue(`device:${device}`), p_browser: labels.browser, p_os: labels.os,
          p_session_id: null, p_remember: false,
        });
        const email = (await admin.auth.admin.getUserById(claim.user_id)).data.user?.email;
        if (email) await tellOfNewDevice(codeDeps(admin, null), { id: claim.user_id, email }, seen, `${labels.browser} on ${labels.os}`, true);
      }
      return { ok: true, status: 'allowed', session };
    };
    const reply: { ok: boolean; code?: string } =
      action === 'wa_start'
        ? await startWaLogin(waDeps(admin), {
            purpose: text(body.purpose, 16) === 'recovery' ? 'recovery' : 'signin', userId: null, sessionId: null, ...labels, place: roughPlace((name) => req.headers.get(name)), ip,
          })
        : action === 'wa_check'
          ? await checkSignIn()
          : action === 'wa_reset'
          ? await resetByWhatsApp(resetDeps, { attempt: text(body.attempt, 64), password: text(body.password, 200), code: text(body.code, 32).trim() })
          : action === 'forgot'
        ? await forgotPassword(deps, { identifier: text(body.identifier, 320), captchaToken: text(body.captcha_token, 4096), device: text(body.device, 64), ip })
        : action === 'reset'
          ? await resetPassword(deps, text(body.token, 128), text(body.password, 200))
          : action === 'cancel_reset'
            ? { ok: await rpc<boolean>(admin, 'mfa_reset_cancel', { p_cancel_hash: await hashValue(text(body.token, 128)) }) }
            : { ok: false, code: 'unknown_action' };
    logOutcome('auth-recovery', reply.ok ? 'ok' : (reply.code ?? 'refused'), started);
    return jsonCors(reply, 200, req);
  } catch {
    await noteSecurity(admin, null, 'error', { key: 'auth-recovery' });
    logOutcome('auth-recovery', 'error', started);
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
