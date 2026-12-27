// Scenario 435: a password alone reaches nothing; the emailed code works once; a stranger's authenticator is ignored.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { newBuyer } from '../p13x-fixtures.mjs';


export const title = 'After a password: a code, or the authenticator';

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;

/** A request as PostgREST would make it, with the sign-in methods in the token. */
async function check(ctx, user, sessionId, { aal = 'aal1', method = 'password' } = {}) {
  const claims = JSON.stringify({ role: 'authenticated', sub: user, aal, session_id: sessionId, amr: [{ method }] });
  await ctx.admin.query('begin');
  try {
    await ctx.admin.query('set local role authenticated');
    await ctx.admin.query("select set_config('request.jwt.claims', $1, true)", [claims]);
    await ctx.admin.query('select public.request_second_step()');
    await ctx.admin.query('commit');
    return true;
  } catch (error) {
    await ctx.admin.query('rollback');
    assert.match(error.message, /second_step_required/);
    return false;
  }
}

const issue = (ctx, user, hash) => service(ctx, 'select public.login_code_issue($1, $2) r', [user, hash]);
const consume = (ctx, user, hash, session) => service(ctx, 'select public.login_code_consume($1, $2, $3) r', [user, hash, session]);

export const tests = [
  {
    name: 'a password session is refused until the emailed code, which works once and expires',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      const [first, second] = [randomUUID(), randomUUID()];
      assert.equal(await check(ctx, user, first), false);
      assert.equal(await check(ctx, user, first, { method: 'otp' }), true, 'a link from the inbox needs no code');
      const hash = randomUUID();
      assert.equal(await issue(ctx, user, hash), true);
      assert.equal(await consume(ctx, user, 'wrong', first), false);
      assert.equal(await consume(ctx, user, hash, first), true);
      assert.equal(await check(ctx, user, first), true);
      assert.equal(await check(ctx, user, second), false, 'for that session only');
      assert.equal(await consume(ctx, user, hash, second), false, 'once');
      const late = randomUUID();
      await issue(ctx, user, late);
      await ctx.admin.query("update public.login_codes set expires_at = timezone('utc', now()) - interval '1 second' where code_hash = $1", [late]);
      assert.equal(await consume(ctx, user, late, second), false);
      assert.equal(await issue(ctx, user, randomUUID()), true);
      assert.equal(await issue(ctx, user, randomUUID()), false, 'three sends in ten minutes');
    },
  },
  {
    name: 'an authenticator nobody vouched for does not count',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      const factor = (await ctx.admin.query("insert into auth.mfa_factors (user_id, status) values ($1, 'verified') returning id", [user])).rows[0].id;
      const session = randomUUID();
      assert.equal(await check(ctx, user, session, { aal: 'aal2' }), false);
      assert.deepEqual(await service(ctx, 'select public.mfa_unapproved_factors($1) r', [user]), [factor]);
      await service(ctx, 'select public.mfa_approve_factor($1, $2) r', [user, factor]);
      assert.equal(await check(ctx, user, session, { aal: 'aal2' }), true);
      assert.equal(await check(ctx, user, session, { method: 'otp' }), false, 'enrolled: the authenticator, however they signed in');
    },
  },
  {
    name: 'an emailed code or a remembered device never makes anyone staff; browser roles cannot call these',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      const session = randomUUID();
      const staff = (method) =>
        ctx.admin.query('insert into public.mfa_session_passes (session_id, user_id, method) values ($1, $2, $3) on conflict (session_id) do update set method = $3', [session, user, method]);
      const passes = () => service(ctx, "select public.staff_step_ok($1, $2, 'aal1') r", [user, session]);
      for (const method of ['email_code', 'device', 'password_change']) {
        await staff(method);
        assert.equal(await passes(), false, method);
      }
      await staff('recovery');
      assert.equal(await passes(), true);
      for (const call of ["login_code_issue($1, 'h')", 'mfa_approve_factor($1, $1)', "second_step_state($1, $1, 'aal1', true)"]) {
        await assert.rejects(ctx.as({ role: 'authenticated', sub: user }, (c) => c.query(`select public.${call}`, [user])), /permission denied/);
      }
    },
  },
];

