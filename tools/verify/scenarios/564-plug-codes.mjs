/** Scenario 564: invite codes. */
import assert from 'node:assert/strict';
import { createVendor } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { attach, person, plugOff, plugOn, referralOf, referrer } from '../p45-fixtures.mjs';

export const title = 'Plug Track: invite codes';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const mine = (ctx, who, mode = 'buyer') => rpc(ctx, who, 'select public.my_plug_code($1) as r', [mode]);

export const tests = [
  {
    name: 'a code has 8 clear letters, stays the same for its owner, and is stored nowhere',
    async run(ctx) {
      const a = await referrer(ctx);
      assert.match(a.code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
      assert.equal((await mine(ctx, a)).code, a.code);
      const saved = await row(ctx, 'select * from public.plug_codes where user_id = $1', [a.userId]);
      assert.ok(!JSON.stringify(saved).includes(a.code));
      assert.equal(saved.code_hint, a.code.slice(-2));
      assert.notEqual((await referrer(ctx)).code, a.code);
    },
  },
  {
    name: 'capitals, spaces and dashes do not matter; anything else is no code',
    async run(ctx) {
      const a = await referrer(ctx);
      const found = async (t) => (await row(ctx, 'select (public.plug_code_find($1)).user_id as r', [t])).r;
      for (const t of [a.code, a.code.toLowerCase(), ` ${a.code.slice(0, 4)}-${a.code.slice(4)} `, a.code.split('').join(' ')]) assert.equal(await found(t), a.userId, t);
      for (const t of ['', null, `${a.code}A`, 'OOOOOOOO', "x' or 1=1"]) assert.equal(await found(t), null);
    },
  },
  {
    name: 'a new code stops the old one at once; friends who already joined still count; three new ones a day',
    async run(ctx) {
      const a = await referrer(ctx);
      const friend = await person(ctx);
      assert.equal(await attach(ctx, friend, a.code), 'applied');
      const next = await rpc(ctx, a, "select public.plug_regenerate_code('buyer') as r");
      assert.notEqual(next.code, a.code);
      assert.equal(await attach(ctx, await person(ctx), a.code), 'invalid');
      assert.equal(await attach(ctx, await person(ctx), next.code), 'applied');
      assert.equal((await referralOf(ctx, friend)).status, 'JOINED');
      await rpc(ctx, a, "select public.plug_regenerate_code('buyer') as r");
      const last = await rpc(ctx, a, "select public.plug_regenerate_code('buyer') as r");
      await assert.rejects(rpc(ctx, a, "select public.plug_regenerate_code('buyer') as r"), /rate_limited/);
      assert.equal((await mine(ctx, a)).code, last.code, 'a refused change leaves the code in use');
    },
  },
  {
    name: 'a person without a verified number is asked to verify first; the vendor side needs a vendor profile',
    async run(ctx) {
      const a = await person(ctx);
      assert.deepEqual(await mine(ctx, a), { code: null, need: 'verify' });
      await assert.rejects(mine(ctx, a, 'vendor'), /not_a_vendor/);
      await assert.rejects(mine(ctx, a, 'other'), /mode_invalid/);
    },
  },
  {
    name: 'one code for both sides: changing the track moves later friends only',
    async run(ctx) {
      const v = { userId: (await createVendor(ctx.admin, ctx.as, { status: 'approved' })).userId };
      await ctx.admin.query("insert into public.verified_phones (user_id, phone_e164) values ($1, '+2349' || lpad(floor(random() * 1e9)::bigint::text, 9, '0'))", [v.userId]);
      const code = (await mine(ctx, v, 'vendor')).code;
      assert.equal((await mine(ctx, v, 'buyer')).code, code);
      const [one, two] = [await person(ctx), await person(ctx)];
      await attach(ctx, one, code);
      await rpc(ctx, v, "select public.plug_set_track('buyer') as r");
      await attach(ctx, two, code);
      assert.deepEqual([(await referralOf(ctx, one)).referrer_mode, (await referralOf(ctx, two)).referrer_mode], ['vendor', 'buyer']);
    },
  },
  {
    name: 'an account being deleted stops inviting; with Plug off there is no code to see',
    async run(ctx) {
      const a = await referrer(ctx);
      await ctx.admin.query('update public.profiles set deletion_requested_at = now() where id = $1', [a.userId]);
      assert.equal(await attach(ctx, await person(ctx), a.code), 'invalid');
      const b = await referrer(ctx);
      await plugOff(ctx);
      await assert.rejects(mine(ctx, b), /plug_off/);
      assert.equal(await attach(ctx, await person(ctx), b.code), 'off');
    },
  },
];
