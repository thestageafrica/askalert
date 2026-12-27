import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, createVendor, signedIn } from '../helpers.mjs';

export const title = 'Staff changes: not yourself, never the last super admin, deactivating ends sessions';

export async function setup() {
  return {};
}

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const setRole = (ctx, actor, user, role) => service(ctx, 'select public.staff_set_role($1, $2, $3) r', [actor, user, role]);
const setActive = (ctx, actor, user, active) => service(ctx, 'select public.staff_set_active($1, $2, $3) r', [actor, user, active]);
const staff = async (ctx, role) => (await createAdmin(ctx.admin, role)).userId;
const roles = async (ctx, user) =>
  (await ctx.admin.query("select role, status from public.user_roles where user_id = $1 and role like 'admin%'", [user])).rows;
/** Only the people a test makes are super admins. */
const alone = (ctx) => ctx.admin.query("delete from public.user_roles where role = 'admin_super'");
const session = (user) => ({ role: 'authenticated', sub: user, session_id: randomUUID(), aal: 'aal2', iat: Math.floor(Date.now() / 1000) - 60 });
const isAdmin = async (ctx, who) => (await ctx.as(who, (c) => c.query('select public.is_admin() r'))).rows[0].r;

export const tests = [
  {
    name: 'the last super admin cannot be changed or deactivated, by themselves or anyone',
    async run(ctx) {
      await alone(ctx);
      const only = await staff(ctx, 'admin_super');
      assert.equal((await setRole(ctx, only, only, 'admin_support')).reason, 'not_yourself');
      assert.equal((await setActive(ctx, only, only, false)).reason, 'not_yourself');
      const ops = await staff(ctx, 'admin_operations');
      await assert.rejects(setRole(ctx, ops, only, 'admin_readonly'), /not_authorised/);
      await assert.rejects(setActive(ctx, ops, only, false), /not_authorised/);
      // A frozen second super admin does not count, and cannot act.
      const frozen = await staff(ctx, 'admin_super');
      await ctx.admin.query('insert into public.account_freezes (user_id, source) values ($1, \'staff\')', [frozen]);
      assert.equal(await service(ctx, 'select public.staff_is_last_super($1) r', [only]), true);
      await assert.rejects(setRole(ctx, frozen, only, 'admin_readonly'), /not_authorised/);
      assert.deepEqual(await roles(ctx, only), [{ role: 'admin_super', status: 'active' }]);
    },
  },
  {
    name: 'a super admin changes a role, leaving one; the change is audited',
    async run(ctx) {
      const boss = await staff(ctx, 'admin_super');
      const other = await staff(ctx, 'admin_support');
      assert.equal((await setRole(ctx, boss, other, 'admin_readonly')).ok, true);
      assert.deepEqual(await roles(ctx, other), [{ role: 'admin_readonly', status: 'active' }]);
      const { rows } = await ctx.admin.query("select payload from public.audit_log where action = 'staff.role_changed' and record_id = $1", [other]);
      assert.deepEqual(rows[0].payload, { from: 'admin_support', to: 'admin_readonly' });
      const list = await service(ctx, 'select public.staff_list($1) r', [boss]);
      const row = list.find((r) => r.user_id === other);
      assert.equal(row.role, 'admin_readonly');
      assert.equal(row.two_factor, false);
      assert.equal(row.self, false);
      await assert.rejects(service(ctx, 'select public.staff_list($1) r', [other]), /not_authorised/);
    },
  },
  {
    name: 'deactivating ends every session and takes the role away until reactivated',
    async run(ctx) {
      const boss = await staff(ctx, 'admin_super');
      const other = await staff(ctx, 'admin_operations');
      const factor = randomUUID();
      await ctx.admin.query("insert into auth.mfa_factors (id, user_id, status) values ($1, $2, 'verified')", [factor, other]);
      await ctx.admin.query('insert into public.mfa_approved_factors (factor_id, user_id) values ($1, $2)', [factor, other]);
      const before = session(other);
      assert.equal(await isAdmin(ctx, before), true);
      assert.equal((await setActive(ctx, boss, other, false)).ok, true);
      assert.equal(await isAdmin(ctx, before), false);
      const cut = await ctx.admin.query('select 1 from public.account_session_cutoffs where user_id = $1', [other]);
      assert.equal(cut.rows.length, 1, 'tokens issued before now no longer count');
      assert.equal((await setActive(ctx, boss, other, true)).ok, true);
      assert.deepEqual(await roles(ctx, other), [{ role: 'admin_operations', status: 'active' }]);
    },
  },
  {
    name: 'the older role function no longer gives out staff roles, and read-only cannot use it at all',
    async run(ctx) {
      const vendor = await createVendor(ctx.admin, ctx.as);
      const call = (who, user, role, status) =>
        ctx.as(who, (c) => c.query('select public.admin_set_user_role_status($1, $2, $3, $4)', [user, role, status, 'test reason']));
      for (const dbRole of ['admin_readonly', 'admin_support']) {
        const person = await createAdmin(ctx.admin, dbRole);
        await assert.rejects(call(signedIn(person.userId), person.userId, 'admin_super', 'active'), /not_authorised/);
        await assert.rejects(call(signedIn(person.userId), vendor.userId, 'vendor', 'suspended'), /not_authorised/);
      }
      for (const dbRole of ['admin_super', 'admin_operations']) {
        const person = await createAdmin(ctx.admin, dbRole);
        await assert.rejects(call(signedIn(person.userId), person.userId, 'admin_super', 'active'), /Staff page/);
        await call(signedIn(person.userId), vendor.userId, 'vendor', 'suspended');
      }
    },
  },
];
