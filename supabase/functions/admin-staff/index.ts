/**
 * admin-staff: staff invitations and staff changes.
 *   { action: "open" | "accept", token, … } → the emailed link. The token is the only credential.
 *   { action: "list" | "invite" | "resend" | "revoke" | "set_role" | "set_active", … } → an active super admin whose
 *   session passed two-factor, checked here and again in the database.
 * Logs hold the function name, outcome and duration only: never an email, a token or a link.
 */
import { preflight, jsonCors } from '../_shared/cors.ts';
import { staffPassed, verifyUser } from '../_shared/auth.ts';
import { acceptLink, invite, newLinkToken, openLink, resend, setRole, type AcceptDeps, type DbReply, type Peek, type StaffDeps, type StaffRole } from '../_shared/staff-admin.ts';
import { freshCheck } from '../_shared/account-mfa.ts';
import { mfaDeps } from '../_shared/account-mfa-env.ts';
import { verifiedFactor } from '../_shared/second-step.ts';
import { passwordProblem } from '../_shared/password-rules.ts';
import { sendAccountMail } from '../_shared/account-mail-send.ts';
import { clientIp, hashValue, logOutcome, rpc, serviceClient, throttleBegin, throttleSuccess } from '../_shared/account-env.ts';

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, req);
  const started = Date.now();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = text(body.action, 16);
  const done = (reply: { ok: boolean; code?: string; [more: string]: unknown }, status = 200) => {
    logOutcome('admin-staff', reply.ok ? 'ok' : (reply.code ?? 'failed'), started);
    return jsonCors(reply, status, req);
  };
  try {
    const admin = serviceClient();
    const hash = (token: string) => hashValue(`invite:${token}`);

    if (action === 'open' || action === 'accept') {
      const address = `invite-ip:${clientIp(req) || 'none'}`;
      const accept: AcceptDeps = {
        hash,
        throttle: async (key) => (await throttleBegin(admin, [`invite:${key}`], true, [address])).status === 'ok',
        clearThrottle: async (key) => {
          await throttleSuccess(admin, [`invite:${key}`], [address]);
        },
        peek: (key) => rpc<Peek>(admin, 'staff_invitation_peek', { p_token_hash: key }),
        claim: async (key) => {
          await rpc<null>(admin, 'staff_invitation_claim', { p_token_hash: key });
        },
        passwordProblem: (password, email) => passwordProblem(password, { email }),
        // Opening the emailed link proves the address.
        setPassword: async (id, password) => !(await admin.auth.admin.updateUserById(id, { password, email_confirm: true })).error,
        signIn: async (email, password) => {
          const { data, error } = await serviceClient().auth.signInWithPassword({ email, password });
          return error || !data.session
            ? null
            : { access_token: data.session.access_token, refresh_token: data.session.refresh_token, userId: data.session.user.id };
        },
        grant: (id, key) => rpc<boolean>(admin, 'staff_invitation_accept', { p_user_id: id, p_token_hash: key }),
      };
      const token = text(body.token, 64);
      return done(action === 'open' ? await openLink(accept, token) : await acceptLink(accept, token, text(body.password, 200)));
    }

    const auth = await verifyUser(req);
    if (!auth.ok) return auth.response;
    // Role and assurance level, checked here as well as in the database.
    const { data: superRole } = await admin
      .from('user_roles').select('user_id').eq('user_id', auth.userId).eq('role', 'admin_super').eq('status', 'active').maybeSingle();
    if (!superRole || !(await staffPassed(auth))) return done({ ok: false, code: 'not_authorised' }, 403);

    const actor = auth.userId;
    const proof = { password: text(body.password, 200), code: text(body.code, 6).trim() };
    const id = text(body.id, 36);
    const staff: StaffDeps = {
      origin: Deno.env.get('ADMIN_SITE_URL') || 'https://admin.askalert.com',
      hash,
      newToken: () => newLinkToken(crypto.getRandomValues(new Uint8Array(32))),
      freshCheck: async (given) => {
        const factor = verifiedFactor(auth.user);
        if (!factor) return { ok: false, code: 'no_authenticator' };
        return freshCheck(mfaDeps(admin, auth.token), { id: actor, email: auth.email }, factor, { password: given.password, emailCode: '', totp: given.code });
      },
      create: (email, role, note, tokenHash) =>
        rpc<DbReply>(admin, 'staff_invitation_create', { p_actor: actor, p_email: email, p_role: role, p_note: note, p_token_hash: tokenHash }),
      resend: (invitation, tokenHash) => rpc<DbReply>(admin, 'staff_invitation_resend', { p_actor: actor, p_id: invitation, p_token_hash: tokenHash }),
      roleOfInvitation: async (invitation) => {
        const { data } = await admin.from('admin_invitations').select('role').eq('id', invitation).maybeSingle();
        return (data?.role as StaffRole | undefined) ?? null;
      },
      ensureAccount: async (email) => {
        if (await rpc<string | null>(admin, 'staff_user_id', { p_email: email })) return true;
        return !(await admin.auth.admin.createUser({ email, email_confirm: false })).error;
      },
      mail: (email, link, hours) => sendAccountMail(email, 'staff_invite', { link, hours }),
    };

    if (action === 'list') {
      const invitations = await rpc<Record<string, unknown>>(admin, 'staff_invitations', { p_actor: actor });
      return done({ ok: true, ...invitations, staff: await rpc<unknown>(admin, 'staff_list', { p_actor: actor }) });
    }
    if (action === 'invite') {
      return done(await invite(staff, { email: text(body.email, 254), role: text(body.role, 32), note: text(body.note, 500), ...proof }));
    }
    if ((action === 'resend' || action === 'revoke' || action === 'set_role' || action === 'set_active') && !UUID.test(id)) {
      return done({ ok: false, code: 'not_found' });
    }
    if (action === 'resend') return done(await resend(staff, { id, ...proof }));
    if (action === 'revoke') {
      const row = await rpc<DbReply>(admin, 'staff_invitation_revoke', { p_actor: actor, p_id: id });
      return done({ ok: row.ok, code: row.reason });
    }
    if (action === 'set_role') {
      const apply = (userId: string, role: StaffRole) => rpc<DbReply>(admin, 'staff_set_role', { p_actor: actor, p_user_id: userId, p_role: role });
      return done(await setRole({ freshCheck: staff.freshCheck, apply }, { userId: id, role: text(body.role, 32), ...proof }));
    }
    if (action === 'set_active') {
      const row = await rpc<DbReply>(admin, 'staff_set_active', { p_actor: actor, p_user_id: id, p_active: body.active === true });
      return done({ ok: row.ok, code: row.reason });
    }
    return done({ ok: false, code: 'unknown_action' }, 400);
  } catch {
    return done({ ok: false, code: 'failed' }, 500);
  }
});
