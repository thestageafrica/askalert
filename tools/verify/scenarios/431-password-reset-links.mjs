import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { signedIn } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000320_password_reset_links${ext}`, import.meta.url), 'utf8');

export const title = 'A password reset link works once, for 30 minutes';

export async function setup() {
  return {};
}

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const issue = (ctx, user, hash) => service(ctx, 'select public.password_reset_issue($1, $2) r', [`${user}@P13X.test`, hash]);
const consume = (ctx, hash) => service(ctx, 'select public.password_reset_consume($1) r', [hash]);

export const tests = [
  {
    name: 'single use, only the newest, gone after 30 minutes',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
      assert.equal(await issue(ctx, randomUUID(), a), false, 'no account, no link');
      assert.equal(await issue(ctx, user, a), true);
      assert.equal(await issue(ctx, user, b), true);
      assert.equal(await consume(ctx, a), null, 'replaced');
      assert.equal((await consume(ctx, b)).id, user);
      assert.equal(await consume(ctx, b), null, 'used');
      await issue(ctx, user, c);
      const [row] = (await ctx.admin.query("select expires_at - created_at as life from public.password_reset_tokens where token_hash = $1", [c])).rows;
      assert.equal(row.life.minutes, 30);
      await ctx.admin.query("update public.password_reset_tokens set expires_at = timezone('utc', now()) - interval '1 second' where token_hash = $1", [c]);
      assert.equal(await consume(ctx, c), null, 'expired');
    },
  },
  {
    name: 'the owner details come from the account, and looking does not use the link; 321 rolls back',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      await ctx.admin.query('update public.profiles set phone_e164 = $2 where id = $1', [user, '+2348039994310']);
      const hash = randomUUID();
      await issue(ctx, user, hash);
      const peek = await service(ctx, 'select public.password_reset_peek($1) r', [hash]);
      assert.equal(peek.email, `${user}@p13x.test`);
      assert.equal(peek.phone, '+2348039994310');
      assert.equal((await consume(ctx, hash)).id, user);
      assert.equal(await service(ctx, 'select public.password_reset_peek($1) r', [hash]), null);
      await assert.rejects(ctx.as(signedIn(user), (c) => c.query('select public.account_password_context($1)', [user])), /permission denied/);
      const file = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000321_password_owner_details${ext}`, import.meta.url), 'utf8');
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      await ctx.admin.query(file('migrations', '.sql'));
    },
  },
  {
    name: 'changing the password voids a waiting link; no browser role can use the functions; 320 rolls back',
    async run(ctx) {
      const user = await newBuyer(ctx.admin);
      const hash = randomUUID();
      await issue(ctx, user, hash);
      await ctx.admin.query("update auth.users set encrypted_password = 'new-hash' where id = $1", [user]);
      assert.equal(await consume(ctx, hash), null);
      await assert.rejects(ctx.as(signedIn(user), (c) => c.query("select public.password_reset_consume('x')")), /permission denied/);
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await ctx.admin.query(sql('migrations', '.sql'));
    },
  },
];
