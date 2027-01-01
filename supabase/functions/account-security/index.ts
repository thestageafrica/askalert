/**
 * account-security: what a person does to their own sign-in and WhatsApp number.
 *   { action: "status" }         → whether the account has a password
 *   { action: "email_code" }     → a 6-digit code by email, for an account with no password
 *   { action: "remove_number" }  → after the password (or the code), takes the WhatsApp number off the account
 *   { action: "change_password" } → current and new password; ends every other session
 *   { action: "mfa_verify" }     → the authenticator code, at sign-in or to turn two-factor on
 *   { action: "mfa_off" }        → password and code, then the authenticator is removed
 *   { action: "recovery_verify" } → a recovery code at sign-in
 *   { action: "recovery_new" }   → new recovery codes, with a code from the app
 *   { action: "reset_request" | "reset_skip" } → super admin only: a lost authenticator, after a day's wait
 *   { action: "code_send" | "code_verify" } → the emailed second-step code, for an account with no authenticator
 *   { action: "wa_start" | "wa_check" } → WhatsApp as the second step
 *   { action: "number_change", … } → asked before a verified WhatsApp number is replaced
 *   { action: "devices" | "forget_device" } → remembered devices; "staff_devices" → every browser of the last 90 days
 * Before the second step is passed only status and the actions that pass it are allowed.
 * The account comes from the token, never from the body. Logs hold the function name, outcome and duration only.
 */
import { preflight, jsonCors } from '../_shared/cors.ts';
import { sessionState, staffPassed, verifyUser } from '../_shared/auth.ts';
import { freshCheck, replaceRecoveryCodes, turnOff, useRecovery, verifySecondStep } from '../_shared/account-mfa.ts';
import { codeDeps, mfaDeps, resetDeps, sixDigits } from '../_shared/account-mfa-env.ts';
import { applyDueReset, requestReset, skipDelay } from '../_shared/account-mfa-reset.ts';
import { verifiedFactor } from '../_shared/second-step.ts';
import { checkWaLogin, roughPlace, startWaLogin } from '../_shared/wa-login.ts';
import { waDeps } from '../_shared/wa-login-env.ts';
import { checkLoginCode, deviceLabels, sendLoginCode, tellOfNewDevice, type Visit } from '../_shared/account-second-code.ts';
import { sendAccountMail } from '../_shared/account-mail-send.ts';
import { emailCode, removeNumber, type RemoveNumberDeps, type Reply } from '../_shared/account-security.ts';
import { changePassword } from '../_shared/account-password.ts';
import { passwordDeps } from '../_shared/account-password-env.ts';
import { noteTrust, readSignals } from '../_shared/trust.ts';
import { noteSecurity, securityBlocked } from '../_shared/security.ts';
import { hashValue, logOutcome, rpc, serviceClient } from '../_shared/account-env.ts';

const text = (value: unknown) => (typeof value === 'string' ? value : '');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, req);
  const started = Date.now();
  const auth = await verifyUser(req, { allowFirstStep: true });
  if (!auth.ok) return auth.response;
  const user = { id: auth.userId, email: auth.email };
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = text(body.action);

  const admin = serviceClient();
  try {
    const deps: RemoveNumberDeps = {
      hasPassword: (id) => rpc<boolean>(admin, 'account_has_password', { p_user_id: id }),
      issueCode: async (id, code) => rpc<boolean>(admin, 'account_code_issue', { p_user_id: id, p_code_hash: await hashValue(`${id}:${code}`) }),
      removeNumber: (id) => rpc<{ ok: boolean; reason?: string }>(admin, 'service_remove_whatsapp_number', { p_user_id: id }),
      clearPhoneMetadata: async (id) => {
        await admin.auth.admin.updateUserById(id, { user_metadata: { phone_e164: null } });
      },
      mail: sendAccountMail,
      newCode: sixDigits,
    };

    const factor = verifiedFactor(auth.user);
    const pending = auth.user.factors?.find((f) => f.status !== 'verified')?.id ?? null;
    const given = { password: text(body.password), emailCode: text(body.email_code).trim(), totp: text(body.totp).trim() };
    const state = await sessionState(auth.user, auth.token);
    const mfa = () => mfaDeps(admin, auth.token, async () => state.ok);
    const codes = codeDeps(admin, auth.sessionId);
    const labels = deviceLabels(req.headers.get('user-agent') ?? '');
    const device = text(body.device).slice(0, 64);
    /** Remembers the device when asked, and emails about one not seen before. */
    const visit = async (secondStep: boolean, remember: boolean): Promise<Visit | null> => {
      if (!device) return null;
      const seen = await rpc<Visit>(admin, 'device_visit', {
        p_user_id: user.id, p_hash: await hashValue(`device:${device}`), p_browser: labels.browser, p_os: labels.os,
        p_session_id: auth.sessionId, p_remember: remember,
      });
      if (seen.is_new) await noteSecurity(admin, req, 'staff_device', { device, user: user.id, details: { device: `${labels.browser} on ${labels.os}` } });
      await tellOfNewDevice(codes, user, seen, `${labels.browser} on ${labels.os}`, secondStep);
      return seen;
    };
    const hasWhatsApp = async (id: string) =>
      Boolean((await admin.from('profiles').select('phone_verified_at').eq('id', id).maybeSingle()).data?.phone_verified_at);
    const PASSING = ['status', 'mfa_verify', 'recovery_verify', 'code_send', 'code_verify', 'wa_start', 'wa_check'];
    let reply: Reply;
    if (!PASSING.includes(action) && !state.ok) reply = { ok: false, code: 'second_step_required' };
    else if (action === 'mfa_verify' || action === 'recovery_verify' || action === 'code_verify') {
      const code = text(body.code).trim();
      reply =
        action === 'mfa_verify' ? await verifySecondStep(mfa(), user, { verified: factor, pending }, code)
        : action === 'recovery_verify' ? await useRecovery(mfa(), user, code)
        : await checkLoginCode(codes, user, code);
      if (reply.ok) await visit(true, body.remember === true);
    } else if (action === 'code_send') reply = await sendLoginCode(codes, user);
    else if (action === 'wa_start') {
      reply = await startWaLogin(waDeps(admin), {
        purpose: 'second_step', userId: user.id, sessionId: auth.sessionId, ...labels,
        place: roughPlace((name) => req.headers.get(name)), ip: req.headers.get('cf-connecting-ip') ?? user.id,
      });
    } else if (action === 'wa_check') {
      // Only the session that asked can spend it.
      const claim = await checkWaLogin(waDeps(admin), text(body.attempt), (seen) => seen.user_id === user.id && seen.session_id === auth.sessionId);
      if (claim.status === 'allowed' && auth.sessionId) {
        await rpc(admin, 'second_step_grant', { p_user_id: user.id, p_session_id: auth.sessionId, p_method: 'whatsapp' });
        await visit(true, body.remember === true);
      }
      reply = { ok: true, status: claim.status };
    }
    else if (action === 'devices') reply = { ok: true, devices: await rpc(admin, 'device_list', { p_user_id: user.id }) };
    else if (action === 'staff_devices') reply = { ok: true, devices: await rpc(admin, 'staff_devices', { p_user_id: user.id, p_session_id: auth.sessionId }) };
    else if (action === 'forget_device') {
      await rpc(admin, 'device_remove', { p_user_id: user.id, p_device_id: text(body.id) || null });
      reply = { ok: true };
    } else if (action === 'status' && (await securityBlocked(admin, null, { user: user.id }))) {
      // A stopped person: this session ends here, whichever way they signed in.
      await admin.auth.admin.signOut(auth.token, 'local');
      reply = { ok: false, code: 'blocked' };
    } else if (action === 'status') {
      // A reset whose day has passed takes effect now, as the person signs in.
      const reset = factor ? await applyDueReset(resetDeps(admin, mfa()), user.id) : false;
      // A remembered device lets the session through here.
      await visit(false, false);
      // The page sends its signals once a day for a sign-in, not on every page.
      if (device && body.signals === true) {
        await noteTrust(admin, req, 'sign_in', user.id, readSignals(body));
        await noteSecurity(admin, req, 'sign_up_device', { device, user: user.id });
      }
      const after = await sessionState(auth.user, auth.token);
      const ok = reset || after.ok;
      if (ok) {
        for (const id of await rpc<string[]>(admin, 'mfa_unapproved_factors', { p_user_id: user.id })) await admin.auth.admin.mfa.deleteFactor({ id, userId: user.id });
      }
      reply = { ok: true, has_password: await deps.hasPassword(user.id), second_step_ok: ok, need: ok ? null : after.need, reset, whatsapp: await hasWhatsApp(user.id) };
    } else if (action === 'reset_request' || action === 'reset_skip') {
      if (!(await staffPassed(auth))) reply = { ok: false, code: 'second_step_required' };
      else if (action === 'reset_skip') reply = await skipDelay(resetDeps(admin, mfa()), user.id, text(body.id));
      else reply = await requestReset(resetDeps(admin, mfa()), user.id, text(body.account).trim(), text(body.reason), text(body.identity_note));
    }
    else if (action === 'recovery_new') reply = await replaceRecoveryCodes(mfa(), user, factor, text(body.code).trim());
    else if (action === 'mfa_off') reply = await turnOff(mfa(), user, factor, given);
    else if (action === 'email_code') reply = await emailCode(deps, user);
    else if (action === 'remove_number') reply = await removeNumber(deps, user, () => freshCheck(mfa(), user, factor, given));
    else if (action === 'number_change') {
      reply = await freshCheck(mfa(), user, factor, given);
      if (reply.ok) await rpc(admin, 'number_change_grant', { p_user_id: user.id });
      reply = { ok: reply.ok, code: reply.code };
    }
    else if (action === 'change_password') {
      // Asked again even on a remembered device: with two-factor on, a current code too.
      const proof = factor ? await freshCheck(mfa(), user, factor, { password: text(body.current), emailCode: '', totp: given.totp }) : { ok: true };
      reply = proof.ok ? await changePassword(passwordDeps(admin), user, text(body.current), text(body.password)) : proof;
    }
    else reply = { ok: false, code: 'unknown_action' };

    logOutcome('account-security', reply.ok ? 'ok' : (reply.code ?? 'refused'), started);
    return jsonCors(reply, 200, req);
  } catch {
    await noteSecurity(admin, null, 'error', { key: 'account-security' });
    logOutcome('account-security', 'error', started);
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
