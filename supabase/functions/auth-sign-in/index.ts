/**
 * auth-sign-in: email or WhatsApp number plus password. The browser never learns the email behind a number.
 * Open to signed-out visitors; limits are kept per identifier, device and address, on hashes.
 * Logs hold the function name, outcome and duration only.
 */
import { preflight, jsonCors } from '../_shared/cors.ts';
import { FAILURE_FLOOR_MS, signIn } from '../_shared/account-signin.ts';
import { addressBlocked, noteTrust, readSignals } from '../_shared/trust.ts';
import { noteSecurity, securityBlocked, sessionUser } from '../_shared/security.ts';
import { clientIp, hashValue, logOutcome, rpc, serviceClient, sleep, throttleBegin, throttleSuccess, verifyTurnstile } from '../_shared/account-env.ts';

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, req);
  const started = Date.now();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ip = clientIp(req);
  const device = text(body.device, 64);
  const admin = serviceClient();
  const blocked = async () => {
    await sleep(FAILURE_FLOOR_MS);
    logOutcome('auth-sign-in', 'blocked', started);
    return jsonCors({ ok: false, code: 'blocked' }, 200, req);
  };
  try {
    if (await securityBlocked(admin, req, { device })) return await blocked();
    if (await addressBlocked(admin, req)) {
      await sleep(FAILURE_FLOOR_MS);
      logOutcome('auth-sign-in', 'address_blocked', started);
      return jsonCors({ ok: false, code: 'locked' }, 200, req);
    }
    const reply = await signIn(
      {
        verifyCaptcha: (token) => verifyTurnstile(token, ip),
        throttleBegin: (keys, captchaOk, shared) => throttleBegin(admin, keys, captchaOk, shared),
        throttleSuccess: async (clear, refund) => {
          await throttleSuccess(admin, clear, refund);
        },
        emailForPhone: (phone) => rpc<string | null>(admin, 'account_email_for_phone', { p_phone: phone }),
        passwordSession: async (email, password) => {
          const { data, error } = await serviceClient().auth.signInWithPassword({ email, password });
          return error || !data.session ? null : { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
        },
        now: Date.now,
        sleep,
      },
      {
        identifier: text(body.identifier, 320),
        password: text(body.password, 200),
        captchaToken: text(body.captcha_token, 4096),
        device,
        ip,
      },
    );
    if (!reply.ok && reply.code !== 'captcha_required') {
      await noteTrust(admin, req, 'failed_sign_in', null, readSignals(body));
      await noteSecurity(admin, req, 'failed_sign_in', { device, key: await hashValue(`id:${text(body.identifier, 320).trim().toLowerCase()}`) });
    }
    const person = reply.ok ? sessionUser(reply.session.access_token) : null;
    if (reply.ok && person && (await securityBlocked(admin, null, { user: person }))) {
      await admin.auth.admin.signOut(reply.session.access_token, 'local');
      return await blocked();
    }
    logOutcome('auth-sign-in', reply.ok ? 'ok' : reply.code, started);
    return jsonCors(reply, 200, req);
  } catch {
    await noteSecurity(admin, null, 'error', { key: 'auth-sign-in' });
    logOutcome('auth-sign-in', 'error', started);
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
