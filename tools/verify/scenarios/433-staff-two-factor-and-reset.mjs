// Scenario 433: staff roles need the second step; a reset waits 24 hours and can be cancelled.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'Staff need two-factor; a reset waits a day';

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const asUser = (user, aal = 'aal2', sessionId = randomUUID()) => ({ role: 'authenticated', sub: user, aal, sessionId });
const isAdmin = async (ctx, who) =>
  (await ctx.as(who, (c) => c.query("select public.is_admin() a, public.has_admin_role(array['admin_super']) b"))).rows[0];

async function staff(ctx, role = 'admin_super', enrolled = true) {
  const id = await newBuyer(ctx.admin);
  await ctx.admin.query("insert into public.user_roles (user_id, role, status) values ($1, $2, 'active') on conflict do nothing", [id, role]);
  if (enrolled) {
    await ctx.admin.query(
      "with f as (insert into auth.mfa_factors (user_id, status) values ($1, 'verified') returning id) insert into public.mfa_approved_factors (factor_id, user_id) select id, $1 from f",
      [id],
    );
  }
  return id;
}
const request = (ctx, actor, target, note = null) =>
  service(ctx, "select public.mfa_reset_request($1, $2, 'Lost their phone on Monday', $3, $4) r", [actor, target, note, randomUUID()]);
const due = (ctx, user) => service(ctx, 'select public.mfa_reset_take_due($1) r', [user]);
const open = async (ctx, user) =>
  (await ctx.admin.query('select * from public.mfa_reset_requests where user_id = $1 and cancelled_at is null and executed_at is null', [user])).rows[0];

export const tests = [
  {
    name: 'a staff role is nothing at aal1, with or without an authenticator',
    async run(ctx) {
      const boss = await staff(ctx);
      const unenrolled = await staff(ctx, 'admin_super', false);
      assert.deepEqual(await isAdmin(ctx, asUser(boss)), { a: true, b: true });
      assert.deepEqual(await isAdmin(ctx, asUser(boss, 'aal1')), { a: false, b: false });
      assert.deepEqual(await isAdmin(ctx, asUser(unenrolled, 'aal1')), { a: false, b: false });
      await assert.rejects(ctx.as(asUser(unenrolled, 'aal1'), (c) => c.query('select public.admin_mfa_reset_list()')), /not_authorised/);
    },
  },
  {
    name: 'every database function that reads staff roles for the caller goes through the gate',
    async run(ctx) {
      // These helpers refuse the caller through the gate, so a function that calls one of them is covered too.
      const helpers = ['club_staff', 'supply_staff', 'support_staff_check'];
      const gated = await ctx.admin.query("select proname from pg_proc where pronamespace = 'public'::regnamespace and proname = any($1) and prosrc ~ 'if [^;]*not public.has_admin_role\\(p_roles\\)' order by 1", [helpers]);
      assert.deepEqual(gated.rows.map((r) => r.proname), helpers);
      const { rows } = await ctx.admin.query(`
        select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.prosrc ~ 'user_roles' and p.prosrc ~ 'auth\\.uid'
           and p.prosrc !~ '(is_admin|has_admin_role|staff_session_ok|club_staff|supply_staff|support_staff_check|security_staff)\\s*\\('
           and p.proname <> 'admin_list_my_roles' and p.proname <> 'admin_accept_invitation'
         order by 1`);
      assert.deepEqual(rows.map((r) => r.proname), []);
    },
  },
  {
    name: 'the security page and its permission are closed without the second step (security_staff goes through the gate)',
    async run(ctx) {
      const boss = await staff(ctx);
      const helper = await staff(ctx, 'admin_support');
      const give = (who) => ctx.as(who, (c) => c.query("select public.admin_set_security_access($1, true, 'Needs to see it')", [helper]));
      const look = (who) => ctx.as(who, (c) => c.query('select public.admin_security_events()'));
      await assert.rejects(give(asUser(boss, 'aal1')), /permission_denied/);
      await assert.rejects(give(asUser(helper)), /permission_denied/);
      assert.equal((await ctx.admin.query("select 1 from public.staff_permissions where user_id = $1 and permission = 'security'", [helper])).rowCount, 0);
      await ctx.admin.query("insert into public.staff_permissions (user_id, permission, given_by) values ($1, 'security', $2)", [helper, boss]);
      await look(asUser(helper));
      await assert.rejects(look(asUser(helper, 'aal1')), /permission_denied/);
      await assert.rejects(look(asUser(boss, 'aal1')), /permission_denied/);
      await ctx.admin.query("delete from public.staff_permissions where user_id = $1 and permission = 'security'", [helper]);
    },
  },
  {
    name: 'a reset waits 24 hours, can be cancelled, and runs once',
    async run(ctx) {
      const boss = await staff(ctx);
      const helper = await staff(ctx, 'admin_support');
      assert.equal((await request(ctx, boss, helper)).kind, 'staff');
      assert.equal((await request(ctx, boss, helper)).reason, 'already_waiting');
      assert.equal(await due(ctx, helper), false, 'not before a day');
      const hours = (await ctx.admin.query("select extract(epoch from execute_after - created_at) / 3600 h from public.mfa_reset_requests where user_id = $1", [helper])).rows[0].h;
      assert.equal(Math.round(Number(hours)), 24);
      assert.equal(await service(ctx, 'select public.mfa_reset_cancel(null, $1) r', [helper]), true);
      await ctx.admin.query("update public.mfa_reset_requests set execute_after = timezone('utc', now()) where user_id = $1", [helper]);
      assert.equal(await due(ctx, helper), false, 'cancelled stays cancelled');
      await request(ctx, boss, helper);
      await ctx.admin.query("update public.mfa_reset_requests set execute_after = timezone('utc', now()) where user_id = $1 and cancelled_at is null", [helper]);
      assert.equal(await due(ctx, helper), true);
      assert.equal(await due(ctx, helper), false, 'once');
    },
  },
  {
    name: 'only a second super admin skips the wait; a user needs an identity note; nobody else may ask',
    async run(ctx) {
      const one = await staff(ctx);
      const two = await staff(ctx);
      const target = await staff(ctx);
      await request(ctx, one, target);
      const row = await open(ctx, target);
      const skip = (actor) => service(ctx, 'select public.mfa_reset_skip_delay($1, $2) r', [actor, row.id]);
      assert.equal((await skip(one)).reason, 'second_admin_needed');
      assert.equal((await skip(target)).reason, 'second_admin_needed');
      assert.equal((await skip(two)).ok, true);
      assert.equal(await due(ctx, target), true);
      assert.equal((await request(ctx, one, one)).reason, 'not_yourself');
      const user = await newBuyer(ctx.admin);
      await ctx.admin.query("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [user]);
      assert.equal((await request(ctx, one, user)).reason, 'identity_note_needed');
      assert.equal((await request(ctx, one, user, 'Matched ID card on a video call')).kind, 'user');
      const support = await staff(ctx, 'admin_support');
      await assert.rejects(request(ctx, support, user), /not_authorised/);
      await assert.rejects(ctx.as(asUser(one), (c) => c.query('select public.mfa_reset_take_due($1)', [user])), /permission denied/);
    },
  },
];
