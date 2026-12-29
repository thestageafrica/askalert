/** Scenario 572: a code entered later, a number seen before, and a change by staff. */
import assert from 'node:assert/strict';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { check, person, phone, placed, plugOff, plugOn, referralOf, referrer, refresh, brief, service, verify } from '../p45-fixtures.mjs';

export const title = 'Plug Track: late entry and changes by staff';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const late = (ctx, who, code) => service(ctx, 'select public.plug_late_entry($1, $2) as r', [who.userId, code]);
const entry = (ctx, who) => rpc(ctx, who, 'select public.my_plug_entry() as r');
const older = (ctx, who, days) => ctx.admin.query('update public.profiles set created_at = created_at - make_interval(days => $2) where id = $1', [who.userId, days]);
/** The number leaves an account, as when a person changes it. */
async function release(ctx, who) {
  await ctx.admin.query('update public.verified_phones set released_at = now() where user_id = $1', [who.userId]);
  await ctx.admin.query('update public.profiles set phone_e164 = null, phone_verified_at = null where id = $1', [who.userId]);
}

export const tests = [
  {
    name: 'inside the window it works once, also after the number is verified; after it, no',
    async run(ctx) {
      const a = await referrer(ctx);
      const who = await person(ctx, { verified: true });
      await older(ctx, who, 6);
      assert.equal((await entry(ctx, who)).open, true);
      assert.equal(await late(ctx, who, 'ABCDEFGH'), 'invalid');
      assert.equal(await late(ctx, who, a.code), 'applied');
      assert.equal((await referralOf(ctx, who)).source, 'LATE_ENTRY');
      assert.deepEqual([(await entry(ctx, who)).open, (await entry(ctx, who)).applied], [false, true]);
      assert.equal(await late(ctx, who, (await referrer(ctx)).code), 'invalid', 'one referrer only');
      const slow = await person(ctx);
      await older(ctx, slow, 8);
      assert.equal((await entry(ctx, slow)).open, false);
      assert.equal(await late(ctx, slow, a.code), 'too_late');
    },
  },
  {
    name: 'a number that was on another account cannot be brought in, now or later',
    async run(ctx) {
      const a = await referrer(ctx);
      const number = phone();
      const first = await person(ctx);
      await verify(ctx, first, number);
      await release(ctx, first);
      const again = await person(ctx);
      await verify(ctx, again, number);
      assert.equal(await late(ctx, again, a.code), 'not_usable');
      const early = await person(ctx);
      assert.equal(await late(ctx, early, a.code), 'applied');
      await release(ctx, again);
      await verify(ctx, early, number);
      assert.equal(await check(ctx, early), 'REJECTED');
      assert.equal((await referralOf(ctx, early)).reverse_reason_code, 'seen_before');
    },
  },
  {
    name: 'staff can move or remove a friend, with a reason, and both tracks are counted again',
    async run(ctx) {
      const [a, b] = [await referrer(ctx), await referrer(ctx)];
      const friend = await placed(ctx, a, 'ACTIVE');
      await refresh(ctx, a);
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const change = (who, code, reason = 'The friend wrote to support') => rpc(ctx, who, 'select public.admin_plug_change_referrer($1, $2, $3) as r', [friend.userId, code, reason]);
      await assert.rejects(change(await createAdmin(ctx.admin, 'admin_support'), b.code), /permission_denied/);
      await assert.rejects(change(ops, b.code, 'no'), /reason_required/);
      await assert.rejects(change(ops, 'ABCDEFGH'), /code_invalid/);
      await change(ops, b.code);
      assert.equal((await referralOf(ctx, friend)).referrer_user_id, b.userId);
      assert.ok((await brief(ctx, a)).includes('2 CREDIT CLAWED_BACK'));
      assert.ok((await brief(ctx, b)).includes('2 CREDIT VESTED'));
      const log = await row(ctx, "select payload from public.audit_log where action = 'plug_referrer_changed' order by created_at desc limit 1");
      assert.deepEqual([log.payload.from, log.payload.to], [a.userId, b.userId]);
      assert.ok(!JSON.stringify(log).includes(b.code));
      await change(ops, '');
      assert.equal((await referralOf(ctx, friend)).status, 'REJECTED');
      await plugOff(ctx);
    },
  },
];
