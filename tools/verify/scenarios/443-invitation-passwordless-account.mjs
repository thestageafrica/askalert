import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { acceptLink, openLink } from '../../../supabase/functions/_shared/staff-admin.ts';
import { passwordProblem } from '../../../supabase/functions/_shared/password-rules.ts';

export const title = 'Staff invitations: an account with no password sets one; an account with a password keeps it';

export async function setup() {
  return {};
}

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const newToken = () => randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');

/** A confirmed account with an open invitation. `stored` stands in for the password hash. */
async function invited(ctx, stored) {
  const actor = (await createAdmin(ctx.admin, 'admin_super')).userId;
  const userId = randomUUID();
  const email = `p${userId.slice(0, 8)}@example.com`;
  await ctx.admin.query('insert into auth.users (id, email, email_confirmed_at, encrypted_password) values ($1, $2, now(), $3)', [userId, email, stored]);
  const token = newToken();
  const made = await service(ctx, 'select public.staff_invitation_create($1, $2, $3, $4, $5) r', [actor, email, 'admin_finance', '', token]);
  assert.equal(made.ok, true, JSON.stringify(made));
  return { userId, email, token };
}

const stored = async (ctx, id) => (await ctx.admin.query('select encrypted_password h from auth.users where id = $1', [id])).rows[0].h;

/** The real database steps; only the sign-in service is stood in for. */
const deps = (ctx) => ({
  hash: async (token) => token,
  throttle: async () => true,
  clearThrottle: async () => {},
  peek: (hash) => service(ctx, 'select public.staff_invitation_peek($1) r', [hash]),
  claim: async (hash) => {
    await service(ctx, 'select public.staff_invitation_claim($1) r', [hash]);
  },
  passwordProblem: (password, email) => passwordProblem(password, { email }),
  setPassword: async (id, password) => {
    await ctx.admin.query('update auth.users set encrypted_password = $2 where id = $1', [id, `hash:${password}`]);
    return true;
  },
  signIn: async (email, password) => {
    const { rows } = await ctx.admin.query('select id from auth.users where email = $1 and encrypted_password = $2', [email, `hash:${password}`]);
    return rows[0] ? { access_token: 'a', refresh_token: 'r', userId: rows[0].id } : null;
  },
  grant: (id, hash) => service(ctx, 'select public.staff_invitation_accept($1, $2) r', [id, hash]),
});

const GOOD = 'violet-harbour-lantern-42';

export const tests = [
  {
    name: 'a confirmed account with no password is asked to set one, under the usual password rules',
    async run(ctx) {
      for (const empty of ['', null]) {
        const x = await invited(ctx, empty);
        assert.deepEqual(await openLink(deps(ctx), x.token), { ok: true, email: x.email, existing: false });
        assert.equal((await acceptLink(deps(ctx), x.token, 'short')).code, 'too_short');
        assert.equal((await acceptLink(deps(ctx), x.token, '1234567890')).code, 'too_common');
        assert.equal(await stored(ctx, x.userId), empty, 'a refused password changes nothing');
        assert.equal((await acceptLink(deps(ctx), x.token, GOOD)).ok, true);
        assert.equal(await stored(ctx, x.userId), `hash:${GOOD}`);
        const role = await ctx.admin.query("select role from public.user_roles where user_id = $1 and status = 'active' and role like 'admin%'", [x.userId]);
        assert.deepEqual(role.rows, [{ role: 'admin_finance' }]);
      }
    },
  },
  {
    name: 'an account with a password is asked for it, and the link never replaces it',
    async run(ctx) {
      const x = await invited(ctx, `hash:${GOOD}`);
      assert.deepEqual(await openLink(deps(ctx), x.token), { ok: true, email: x.email, existing: true });
      assert.equal((await acceptLink(deps(ctx), x.token, 'another-long-password-7')).code, 'wrong_password');
      assert.equal(await stored(ctx, x.userId), `hash:${GOOD}`);
      assert.equal((await acceptLink(deps(ctx), x.token, GOOD)).ok, true);
    },
  },
];
