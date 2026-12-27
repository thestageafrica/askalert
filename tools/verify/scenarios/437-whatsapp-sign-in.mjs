// Scenario 437: LOGIN by WhatsApp. The sender's number decides, only "1" completes, "2" locks the source, once only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'Signing in by WhatsApp';

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const start = (ctx, attempt, code, { purpose = 'signin', user = null, source = randomUUID() } = {}) =>
  service(ctx, "select public.wa_login_start($1, $2, $3, $4, null, 'Chrome', 'Windows', 'Nigeria', $5) r", [attempt, code, purpose, user, source]);
const send = (ctx, code, phone, wamid = randomUUID()) => service(ctx, 'select public.wa_login_code($1, $2, $3, $4) r', [code, phone, `h:${phone}`, wamid]);
const reply = (ctx, phone, allow, wamid = randomUUID()) => service(ctx, 'select public.wa_login_reply($1, $2, $3) r', [phone, allow, wamid]);
const claim = (ctx, attempt, take = true) => service(ctx, 'select public.wa_login_claim($1, $2) r', [attempt, take]);

async function account(ctx, verified = true) {
  const id = await newBuyer(ctx.admin);
  const phone = `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  await ctx.admin.query('update public.profiles set phone_e164 = $2, phone_verified_at = case when $3 then now() end where id = $1', [id, phone, verified]);
  return { id, phone };
}

export const tests = [
  {
    name: 'a code then 1 lets the page in once; a retried webhook changes nothing',
    async run(ctx) {
      const me = await account(ctx);
      const [attempt, code] = [randomUUID(), randomUUID()];
      assert.equal(await start(ctx, attempt, code), 'ok');
      assert.equal(await start(ctx, randomUUID(), code), 'collision');
      const wamid = randomUUID();
      assert.equal((await send(ctx, code, me.phone, wamid)).result, 'ask');
      assert.equal((await send(ctx, code, me.phone, wamid)).result, 'duplicate');
      assert.equal((await claim(ctx, attempt)).status, 'asked', 'the code alone is not enough');
      const yes = randomUUID();
      assert.equal((await reply(ctx, me.phone, true, yes)).result, 'allowed');
      assert.equal((await reply(ctx, me.phone, true, yes)).result, 'duplicate');
      assert.equal((await claim(ctx, attempt)).user_id, me.id);
      assert.equal((await claim(ctx, attempt)).status, 'expired', 'once');
      const left = await ctx.admin.query('select 1 from public.wa_logins where user_id = $1', [me.id]);
      assert.equal(left.rowCount, 0, 'browser and place are gone');
    },
  },
  {
    name: 'the wrong number, an unverified one and a late code do not sign anyone in',
    async run(ctx) {
      const [me, other, loose] = [await account(ctx), await account(ctx), await account(ctx, false)];
      const [attempt, code] = [randomUUID(), randomUUID()];
      await start(ctx, attempt, code, { purpose: 'second_step', user: me.id });
      assert.equal((await send(ctx, code, other.phone)).result, 'not_active');
      assert.equal((await send(ctx, code, loose.phone)).result, 'no_account');
      assert.equal((await reply(ctx, other.phone, true)).result, 'none');
      assert.equal((await claim(ctx, attempt)).status, 'waiting');
      await ctx.admin.query("update public.wa_logins set expires_at = timezone('utc', now()) - interval '1 second' where attempt_hash = $1", [attempt]);
      assert.equal((await send(ctx, code, me.phone)).result, 'not_active');
    },
  },
  {
    name: '2 blocks it and locks that source; five wrong codes lock the sender; browser roles are refused',
    async run(ctx) {
      const me = await account(ctx);
      const [attempt, code, source] = [randomUUID(), randomUUID(), randomUUID()];
      await start(ctx, attempt, code, { source });
      await send(ctx, code, me.phone);
      assert.equal((await reply(ctx, me.phone, false)).result, 'blocked');
      assert.equal((await claim(ctx, attempt)).status, 'blocked');
      assert.equal(await start(ctx, randomUUID(), randomUUID(), { source }), 'limited');
      for (let i = 0; i < 5; i += 1) assert.equal((await send(ctx, randomUUID(), me.phone)).result, 'not_active');
      assert.equal((await send(ctx, randomUUID(), me.phone)).result, 'locked');
      await assert.rejects(ctx.as({ role: 'authenticated', sub: me.id }, (c) => c.query('select public.wa_login_claim($1, true)', [attempt])), /permission denied/);
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.wa_login_reply('x', true, 'y')")), /permission denied/);
    },
  },
];
