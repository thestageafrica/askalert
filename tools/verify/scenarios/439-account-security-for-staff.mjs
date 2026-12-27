// Scenario 439: staff see how an account signs in, never a number; only a super admin freezes; both are audit-logged.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'Account security for staff, and freezing';

async function staff(ctx, role) {
  const id = await newBuyer(ctx.admin);
  await ctx.admin.query("insert into public.user_roles (user_id, role, status) values ($1, $2, 'active')", [id, role]);
  return { role: 'authenticated', sub: id };
}

export const tests = [
  {
    name: 'view for any staff, freeze for super with a reason; others refused',
    async run(ctx) {
      const [support, boss, user] = [await staff(ctx, 'admin_support'), await staff(ctx, 'admin_super'), await newBuyer(ctx.admin)];
      const look = async (who) => (await ctx.as(who, (c) => c.query('select public.admin_account_security($1) r', [user]))).rows[0].r;
      const freeze = (who, frozen, reason) => ctx.as(who, (c) => c.query('select public.admin_set_account_freeze($1, $2, $3)', [user, frozen, reason]));
      const seen = await look(support);
      assert.deepEqual(Object.keys(seen).sort(), ['frozen', 'frozen_at', 'frozen_by', 'last_sign_in_at', 'trusted_devices', 'two_factor']);
      await assert.rejects(look({ role: 'authenticated', sub: user }), /not_authorised/);
      await assert.rejects(look({ role: 'anon' }), /permission denied/);
      await assert.rejects(freeze(support, true, 'Reported stolen phone'), /not_authorised/);
      await assert.rejects(freeze(boss, true, 'short'), /reason_needed/);
      await freeze(boss, true, 'Reported stolen phone');
      assert.equal((await look(boss)).frozen, true);
      const owed = await ctx.as({ role: 'service_role' }, (c) => c.query("select public.second_step_state($1, $2, 'aal1', false) r", [user, randomUUID()]));
      assert.equal(owed.rows[0].r.need, 'frozen');
      await freeze(boss, false, 'Checked identity on a call');
      assert.equal((await look(boss)).frozen, false);
      const log = await ctx.admin.query("select action from public.audit_log where record_id = $1 order by created_at", [user]);
      for (const action of ['account_security_viewed', 'account_frozen', 'account_unfrozen']) assert.ok(log.rows.some((r) => r.action === action), action);
    },
  },
];
