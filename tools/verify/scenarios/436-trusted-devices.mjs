// Scenario 436: a remembered device skips the second step for 30 days, and a new password forgets it.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { newBuyer } from '../p13x-fixtures.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000326_trusted_devices${ext}`, import.meta.url), 'utf8');

export const title = 'Remembered devices';

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const visit = (ctx, user, hash, session, remember = false) =>
  service(ctx, "select public.device_visit($1, $2, 'Chrome', 'Windows', $3, $4) r", [user, hash, session, remember]);
const passed = (ctx, user, session) => service(ctx, 'select public.second_step_passed($1, $2) r', [user, session]);

export const tests = [
  {
    name: 'only a remembered, unexpired device lets a new session through',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      const [a, b, c, d] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      assert.equal((await visit(ctx, user, 'h1', a)).is_new, true);
      await visit(ctx, user, 'h1', b);
      assert.equal(await passed(ctx, user, b), false, 'known is not remembered');
      assert.equal((await visit(ctx, user, 'h1', b, true)).trusted, true);
      await visit(ctx, user, 'h1', c);
      assert.equal(await passed(ctx, user, c), true);
      assert.equal(await service(ctx, "select public.staff_step_ok($1, $2, 'aal1') r", [user, c]), false);
      assert.deepEqual(await visit(ctx, user, 'h2', d), { is_new: true, had_others: true, trusted: false });
      await ctx.admin.query("update public.account_devices set trusted_until = timezone('utc', now()) - interval '1 second' where user_id = $1", [user]);
      await visit(ctx, user, 'h1', d);
      assert.equal(await passed(ctx, user, d), false, '30 days are over');
    },
  },
  {
    name: 'a verified WhatsApp number is replaced only after the fresh check',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      await ctx.admin.query("update public.profiles set phone_e164 = '+2348035550911', phone_verified_at = now() where id = $1", [user]);
      const ask = () => ctx.as({ role: 'authenticated', sub: user }, (c) => c.query("select public.request_phone_verification('+2348035550912')"));
      await assert.rejects(ask(), /fresh_check_needed/);
      await service(ctx, 'select public.number_change_grant($1) r', [user]);
      await ask();
    },
  },
  {
    name: 'removing a device, or changing the password, takes the pass away',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      const [a, b] = [randomUUID(), randomUUID()];
      await visit(ctx, user, 'h1', a, true);
      await visit(ctx, user, 'h1', b);
      const [device] = await service(ctx, 'select public.device_list($1) r', [user]);
      assert.equal(await service(ctx, 'select public.device_remove($1, $2) r', [user, device.id]), 1);
      assert.equal(await passed(ctx, user, b), false);
      await visit(ctx, user, 'h1', a, true);
      await visit(ctx, user, 'h1', b);
      await ctx.admin.query("update auth.users set encrypted_password = 'new-hash' where id = $1", [user]);
      assert.deepEqual(await service(ctx, 'select public.device_list($1) r', [user]), []);
      assert.equal(await passed(ctx, user, b), false);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: user }, (x) => x.query('select public.device_list($1)', [user])), /permission denied/);
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await ctx.admin.query(sql('migrations', '.sql'));
    },
  },
];
