// Scenario 438: a reset by WhatsApp ends everything and locks the payout account; BLOCK freezes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'WhatsApp recovery, BLOCK and the payout lock';

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const state = async (ctx, user, session) => service(ctx, "select public.second_step_state($1, $2, 'aal1', false) r", [user, session]);

async function account(ctx) {
  const id = await newBuyer(ctx.admin);
  const phone = `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  await ctx.admin.query('update public.profiles set phone_e164 = $2, phone_verified_at = now() where id = $1', [id, phone]);
  return { id, phone };
}

export const tests = [
  {
    name: 'a reset signs out every session and device and locks the payout account for 72 hours',
    async run(ctx) {
      const me = await account(ctx);
      const session = randomUUID();
      assert.equal(await service(ctx, 'select public.wa_block($1) r', [me.phone]), false, 'nothing to block yet');
      await service(ctx, "select public.device_visit($1, 'h', 'Chrome', 'Windows', $2, true) r", [me.id, session]);
      await service(ctx, 'select public.wa_recovery_done($1) r', [me.id]);
      assert.deepEqual(await service(ctx, 'select public.device_list($1) r', [me.id]), []);
      const old = { role: 'authenticated', sub: me.id, sessionId: session };
      assert.equal((await ctx.as(old, (c) => c.query('select public.second_step_ok() r'))).rows[0].r, false, 'tokens issued before are refused');
      const until = await service(ctx, 'select public.payout_lock_until($1) r', [me.id]);
      const hours = (new Date(until).getTime() - Date.now()) / 3_600_000;
      assert.ok(Math.abs(hours - 72) < 24.1, 'about three days');
      const vendor = (await ctx.admin.query('select id from public.vendor_profiles where user_id = $1', [me.id])).rows[0]?.id
        ?? (await ctx.admin.query("insert into public.vendor_profiles (user_id, display_name) values ($1, 'Lock Test') returning id", [me.id])).rows[0].id;
      const add = () => ctx.admin.query("insert into public.vendor_bank_accounts (vendor_profile_id, bank_code, bank_name, account_name, account_last4, name_match) values ($1, '044', 'Bank', 'Name', '1234', 'match')", [vendor]);
      await assert.rejects(add(), /payout_locked/);
      await ctx.admin.query("update public.whatsapp_password_resets set payout_locked_until = timezone('utc', now()) - interval '1 second' where user_id = $1", [me.id]);
      await add();
      assert.equal(await service(ctx, 'select public.payout_lock_until($1) r', [me.id]), null);
    },
  },
  {
    name: 'BLOCK freezes the account however it is signed in; browser roles cannot call these',
    async run(ctx) {
      const me = await account(ctx);
      await service(ctx, 'select public.wa_recovery_done($1) r', [me.id]);
      assert.equal(await service(ctx, 'select public.wa_block($1) r', [me.phone]), true);
      assert.deepEqual(await state(ctx, me.id, randomUUID()), { ok: false, need: 'frozen' });
      assert.equal(await service(ctx, "select public.staff_step_ok($1, $2, 'aal2') r", [me.id, randomUUID()]), false);
      for (const call of ['wa_recovery_done($1)', 'payout_lock_until($1)', 'account_revoke_access($1)']) {
        await assert.rejects(ctx.as({ role: 'authenticated', sub: me.id }, (c) => c.query(`select public.${call}`, [me.id])), /permission denied/);
      }
      await assert.rejects(ctx.as({ role: 'authenticated', sub: me.id }, (c) => c.query('select public.admin_payout_locks()')), /not_authorised/);
    },
  },
];
