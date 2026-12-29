/**
 * plug-code: checks a referral code for the sign-up form, for "Enter a referral code" and for the invite link on our own site.
 * Open to signed-out visitors: Turnstile and limits per device, account and network come first. Logs the outcome only, never a code or an ID.
 */
import { jsonCors, preflight } from '../_shared/cors.ts';
import { clientIp, hashValue, logOutcome, rpc, serviceClient, sleep, verifyTurnstile } from '../_shared/account-env.ts';
import { plugCode, sameSecret } from '../_shared/plug-code.ts';

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, req);
  const started = Date.now();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const fromLinkServer = sameSecret(req.headers.get('x-plug-secret') ?? '', Deno.env.get('PLUG_LINK_SECRET') ?? '');
  // The link server passes on the visitor's address: its own would put everyone under one limit.
  const ip = fromLinkServer ? text(body.ip, 64) : clientIp(req);
  try {
    const admin = serviceClient();
    const reply = await plugCode(
      {
        verifyCaptcha: (token) => verifyTurnstile(token, ip),
        allowed: async (people, network) =>
          rpc<boolean>(admin, 'plug_try', {
            p_people: await Promise.all(people.filter(Boolean).map((key) => hashValue(`plug:${key}`))),
            p_network: network ? await hashValue(`plug:${network}`) : null,
          }),
        offer: () => rpc(admin, 'plug_offer', {}),
        open: (code, current) => rpc(admin, 'plug_link_open', { p_code: code, p_current: current }),
        codeOf: (id) => rpc(admin, 'plug_link_code', { p_id: id }),
        ticket: ({ code, id, source, mode }) => rpc(admin, 'plug_ticket', { p_code: code, p_id: id, p_source: source, p_mode: mode }),
        late: (userId, code) => rpc(admin, 'plug_late_entry', { p_user: userId, p_code: code }),
        userId: async () => {
          const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
          const { data, error } = await admin.auth.getUser(token);
          return error ? null : (data.user?.id ?? null);
        },
        now: Date.now,
        sleep,
      },
      {
        action: text(body.action, 20), code: text(body.code, 40), id: text(body.id, 40), mode: text(body.mode, 10),
        device: text(body.device, 64), captchaToken: text(body.captcha_token, 4096), ip, fromLinkServer,
      },
    );
    logOutcome('plug-code', reply.ok ? 'ok' : (reply.code ?? 'refused'), started);
    return jsonCors(reply, 200, req);
  } catch {
    logOutcome('plug-code', 'error', started);
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
