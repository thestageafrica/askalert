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
 * An account with two-factor may only call "status" and "mfa_verify" before it has passed the second step.
 * The account comes from the token, never from the body. Logs hold the function name, outcome and duration only.
 */
import { preflight, jsonCors } from '../_shared/cors.ts';
import { sessionPassed, staffPassed, verifyUser } from '../_shared/auth.ts';
import { replaceRecoveryCodes, turnOff, useRecovery, verifySecondStep } from '../_shared/account-mfa.ts';
import { mfaDeps, resetDeps } from '../_shared/account-mfa-env.ts';
import { applyDueReset, requestReset, skipDelay } from '../_shared/account-mfa-reset.ts';
import { secondStepOk, verifiedFactor } from '../_shared/second-step.ts';
import { sendAccountMail } from '../_shared/account-mail-send.ts';
import { emailCode, removeNumber, type RemoveNumberDeps, type Reply } from '../_shared/account-security.ts';
import { changePassword } from '../_shared/account-password.ts';
import { passwordDeps } from '../_shared/account-password-env.ts';
import { checkPassword, hashValue, logOutcome, rpc, serviceClient, sleep, throttleBegin, throttleSuccess } from '../_shared/account-env.ts';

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

  try {
    const admin = serviceClient();
    const deps: RemoveNumberDeps = {
      hasPassword: (id) => rpc<boolean>(admin, 'account_has_password', { p_user_id: id }),
      checkPassword,
      throttleBegin: (key) => throttleBegin(admin, [key], true),
      throttleSuccess: async (key) => {
        await throttleSuccess(admin, [key]);
      },
      issueCode: async (id, code) => rpc<boolean>(admin, 'account_code_issue', { p_user_id: id, p_code_hash: await hashValue(`${id}:${code}`) }),
      consumeCode: async (id, code) => rpc<boolean>(admin, 'account_code_consume', { p_user_id: id, p_code_hash: await hashValue(`${id}:${code}`) }),
      removeNumber: (id) => rpc<{ ok: boolean; reason?: string }>(admin, 'service_remove_whatsapp_number', { p_user_id: id }),
      clearPhoneMetadata: async (id) => {
        await admin.auth.admin.updateUserById(id, { user_metadata: { phone_e164: null } });
      },
      mail: sendAccountMail,
      newCode: () => String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0'),
      sleep,
    };

    const factor = verifiedFactor(auth.user);
    const pending = auth.user.factors?.find((f) => f.status !== 'verified')?.id ?? null;
    const given = { password: text(body.password), emailCode: text(body.email_code).trim(), totp: text(body.totp).trim() };
    let reply: Reply;
    if (action !== 'status' && action !== 'mfa_verify' && action !== 'recovery_verify' && !(await secondStepOk(auth.user, auth.token, sessionPassed))) reply = { ok: false, code: 'second_step_required' };
    else if (action === 'mfa_verify') reply = await verifySecondStep(mfaDeps(admin, auth.token), user, { verified: factor, pending }, text(body.code).trim());
    else if (action === 'recovery_verify') reply = await useRecovery(mfaDeps(admin, auth.token), user, text(body.code));
    else if (action === 'recovery_new') reply = await replaceRecoveryCodes(mfaDeps(admin, auth.token), user, factor, text(body.code).trim());
    else if (action === 'mfa_off') reply = await turnOff(mfaDeps(admin, auth.token), user, factor, given);
    else if (action === 'status') {
      // A reset whose day has passed takes effect now, as the person signs in.
      const reset = factor ? await applyDueReset(resetDeps(admin, mfaDeps(admin, auth.token)), user.id) : false;
      reply = { ok: true, has_password: await deps.hasPassword(user.id), second_step_ok: reset || (await secondStepOk(auth.user, auth.token, sessionPassed)), reset };
    } else if (action === 'reset_request' || action === 'reset_skip') {
      if (!(await staffPassed(auth))) reply = { ok: false, code: 'second_step_required' };
      else if (action === 'reset_skip') reply = await skipDelay(resetDeps(admin, mfaDeps(admin, auth.token)), user.id, text(body.id));
      else reply = await requestReset(resetDeps(admin, mfaDeps(admin, auth.token)), user.id, text(body.account).trim(), text(body.reason), text(body.identity_note));
    }
    else if (action === 'email_code') reply = await emailCode(deps, user);
    else if (action === 'remove_number') reply = await removeNumber(deps, user, text(body.password), text(body.code).trim());
    else if (action === 'change_password') reply = await changePassword(passwordDeps(admin), user, text(body.current), text(body.password));
    else reply = { ok: false, code: 'unknown_action' };

    logOutcome('account-security', reply.ok ? 'ok' : (reply.code ?? 'refused'), started);
    return jsonCors(reply, 200, req);
  } catch {
    logOutcome('account-security', 'error', started);
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
