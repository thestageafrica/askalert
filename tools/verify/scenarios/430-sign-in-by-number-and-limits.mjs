import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { signedIn } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000319_sign_in_by_number${ext}`, import.meta.url), 'utf8');

export const title = 'Sign-in by number needs a verified number; eight failures lock a person or device; an address has 60 an hour';

export async function setup() {
  return {};
}

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const begin = (ctx, keys, captcha = true, shared = []) =>
  service(ctx, 'select public.auth_throttle_begin($1::text[], $2, $3::text[]) r', [keys, captcha, shared]);

export const tests = [
  {
    name: 'a number finds an account only while it is verified',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      const phone = `+234803${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
      const email = () => service(ctx, 'select public.account_email_for_phone($1) r', [phone]);
      await ctx.admin.query('update public.profiles set phone_e164 = $1 where id = $2', [phone, user]);
      assert.equal(await email(), null, 'typed on the profile is not verified');
      await ctx.admin.query("insert into public.verified_phones (phone_e164, user_id, method) values ($1, $2, 'whatsapp_signup')", [phone, user]);
      assert.equal(await email(), `${user}@p13x.test`);
      await ctx.admin.query('update public.verified_phones set released_at = now() where user_id = $1', [user]);
      assert.equal(await email(), null);
      await assert.rejects(ctx.as(signedIn(user), (c) => c.query('select public.account_email_for_phone($1)', [phone])), /permission denied/);
    },
  },
  {
    name: 'CAPTCHA after three, lock after eight, the same for a key that never existed',
    async run(ctx) {
      const keys = [randomUUID(), randomUUID()];
      for (let i = 0; i < 3; i += 1) assert.equal((await begin(ctx, keys, false)).status, 'ok');
      assert.equal((await begin(ctx, keys, false)).status, 'captcha');
      let last;
      for (let i = 0; i < 5; i += 1) last = await begin(ctx, keys);
      assert.equal(last.status, 'ok');
      assert.ok(last.delay_ms > 0 && last.delay_ms <= 4000);
      assert.equal((await begin(ctx, keys)).status, 'locked');
      assert.equal((await begin(ctx, [keys[0], randomUUID()])).status, 'locked', 'one locked key is enough');
      await ctx.admin.query("update public.auth_throttle set locked_until = now() - interval '1 minute', last_failure_at = now() - interval '16 minutes' where key_hash = any($1)", [keys]);
      assert.equal((await begin(ctx, keys, false)).status, 'ok');
    },
  },
  {
    name: 'eight failures from one address lock nobody else; sixty in an hour do, until the hour ends',
    async run(ctx) {
      const address = randomUUID();
      const attempt = () => begin(ctx, [randomUUID(), randomUUID()], true, [address]);
      for (let i = 0; i < 60; i += 1) assert.equal((await attempt()).status, 'ok', `attempt ${i + 1}`);
      assert.equal((await attempt()).status, 'locked');
      // Quiet for a quarter hour is not enough for an address: the lock runs to the end of its hour.
      await ctx.admin.query("update public.auth_throttle set last_failure_at = now() - interval '20 minutes' where key_hash = $1", [address]);
      assert.equal((await attempt()).status, 'locked');
      await ctx.admin.query("update public.auth_throttle set window_started_at = window_started_at - interval '61 minutes', locked_until = locked_until - interval '61 minutes' where key_hash = $1", [address]);
      assert.equal((await attempt()).status, 'ok');
      const row = (await ctx.admin.query('select failures from public.auth_throttle where key_hash = $1', [address])).rows[0];
      assert.equal(row.failures, 1);
    },
  },
  {
    name: 'success clears the person and gives a shared address only its own attempt back',
    async run(ctx) {
      const [person, address] = [randomUUID(), randomUUID()];
      for (let i = 0; i < 3; i += 1) await begin(ctx, [person, address]);
      await ctx.as({ role: 'service_role' }, (c) => c.query('select public.auth_throttle_success($1::text[], $2::text[])', [[person], [address]]));
      const rows = (await ctx.admin.query('select key_hash, failures from public.auth_throttle where key_hash = any($1)', [[person, address]])).rows;
      assert.deepEqual(rows, [{ key_hash: address, failures: 2 }]);
    },
  },
  {
    name: '319 and 330 roll back and apply again',
    async run(ctx) {
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await ctx.admin.query(sql('migrations', '.sql'));
      for (const [dir, ext] of [['rollbacks', '.down.sql'], ['migrations', '.sql']]) {
        await ctx.admin.query(readFileSync(new URL(`../../../supabase/${dir}/20261211000330_sign_in_lock_limits${ext}`, import.meta.url), 'utf8'));
      }
    },
  },
];
