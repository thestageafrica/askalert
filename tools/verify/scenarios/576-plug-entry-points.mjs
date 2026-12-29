/** Scenario 576: the banner, the invite card and the switch. */
import assert from 'node:assert/strict';
import { rpc } from '../p44-fixtures.mjs';
import { clearedFriend, person, plugOff, plugOn, referrer } from '../p45-fixtures.mjs';

export const title = 'Plug Track: banner, invite card and the off switch';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const ask = (ctx, who, call) => rpc(ctx, who, `select public.${call} as r`);

export const tests = [
  {
    name: 'a hidden banner comes back after seven days',
    async run(ctx) {
      const a = await person(ctx, { verified: true });
      assert.equal((await ask(ctx, a, "my_plug_banner('buyer')")).on, true);
      await ask(ctx, a, 'plug_hide_banner()');
      assert.deepEqual(await ask(ctx, a, "my_plug_banner('buyer')"), { on: false });
      await ctx.admin.query("update public.plug_people set banner_until = banner_until - interval '7 days' where user_id = $1", [a.userId]);
      assert.equal((await ask(ctx, a, "my_plug_banner('buyer')")).on, true);
    },
  },
  {
    name: 'the invite card: never before a job is done, then once, and once more after a rating',
    async run(ctx) {
      const early = await person(ctx, { verified: true });
      assert.equal(await ask(ctx, early, "plug_invite_card('job')"), false);
      const done = await clearedFriend(ctx, (await referrer(ctx)).code);
      assert.equal(await ask(ctx, done, "plug_invite_card('rating')"), false, 'nothing is rated yet');
      assert.deepEqual([await ask(ctx, done, "plug_invite_card('job')"), await ask(ctx, done, "plug_invite_card('job')")], [true, false]);
      const b = (await ctx.admin.query('select id, vendor_user_id from public.bookings where buyer_user_id = $1 limit 1', [done.userId])).rows[0];
      await ctx.admin.query('insert into public.reviews (booking_id, buyer_user_id, vendor_profile_id, rating) select $1, $2, v.id, 5 from public.vendor_profiles v where v.user_id = $3', [b.id, done.userId, b.vendor_user_id]);
      assert.deepEqual([await ask(ctx, done, "plug_invite_card('rating')"), await ask(ctx, done, "plug_invite_card('rating')")], [true, false]);
    },
  },
  {
    name: 'Plug off: no banner, no card, no track and no code; the name can still be turned off',
    async run(ctx) {
      const a = await clearedFriend(ctx, (await referrer(ctx)).code);
      await plugOff(ctx);
      assert.deepEqual(await ask(ctx, a, "my_plug_banner('buyer')"), { on: false });
      assert.deepEqual(await ask(ctx, a, "my_plug_track('buyer')"), { on: false });
      assert.equal(await ask(ctx, a, "plug_invite_card('job')"), false);
      await assert.rejects(ask(ctx, a, "my_plug_code('buyer')"), /plug_off/);
      assert.equal(await ask(ctx, a, 'plug_share_name(false)'), false);
    },
  },
];
