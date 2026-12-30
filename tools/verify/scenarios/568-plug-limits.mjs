/** Scenario 568: the kill switch, the caps, the budget, the end date and the invitee's bonus. */
import assert from 'node:assert/strict';
import { row, withSetting } from '../p44-fixtures.mjs';
import { attach, brief, check, person, placed, plugOff, plugOn, referralOf, referrer, refresh, rewards, run, verify, wallet } from '../p45-fixtures.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Plug Track: switch, caps, budget and end dates';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const budget = (ctx) => row(ctx, 'select spent_minor::int as spent, short_since is not null as short from public.plug_budget');

export const tests = [
  {
    name: 'switched off: nobody moves on and nothing is given; switched on again it carries on',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await person(ctx);
      await attach(ctx, f, a.code);
      await verify(ctx, f);
      await placed(ctx, a, 'ACTIVE');
      await plugOff(ctx);
      await run(ctx);
      assert.equal((await referralOf(ctx, f)).status, 'JOINED');
      assert.deepEqual(await brief(ctx, a), []);
      await plugOn(ctx);
      assert.equal(await check(ctx, f), 'VERIFIED');
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT VESTED']);
    },
  },
  {
    name: 'the budget is counted when a reward is given; when it is used up nothing more is given and staff are told once',
    async run(ctx) {
      const before = await budget(ctx);
      const a = await referrer(ctx);
      await refresh(ctx, a);
      assert.equal((await budget(ctx)).spent, before.spent + 20000);
      await withSetting(ctx, 'plug_budget', before.spent + 20000, async () => {
        await placed(ctx, a, 'ACTIVE');
        await refresh(ctx, a);
        await refresh(ctx, a);
        assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED']);
        assert.deepEqual(await budget(ctx), { spent: before.spent + 20000, short: true });
      });
      assert.equal((await row(ctx, "select count(*)::int as n from public.admin_notifications where entity_id = 'plug_budget'")).n, 1);
      await refresh(ctx, a);
      assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT VESTED']);
      assert.equal((await budget(ctx)).short, false);
      const total = await row(ctx, "select coalesce(sum(value_minor) filter (where status <> 'CLAWED_BACK'), 0)::int + coalesce(sum(debt_minor), 0)::int as n from public.plug_rewards");
      assert.equal((await budget(ctx)).spent, total.n, 'the counter agrees with the rewards');
    },
  },
  {
    name: 'one person cannot be given more than the monthly limit; the rest comes the month after',
    async run(ctx) {
      const a = await referrer(ctx);
      await placed(ctx, a, 'ACTIVE');
      await withSetting(ctx, 'plug_user_month', 40000, async () => {
        await refresh(ctx, a);
        assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED']);
        await ctx.admin.query("update public.plug_rewards set created_at = created_at - interval '32 days' where user_id = $1", [a.userId]);
        await refresh(ctx, a);
        assert.deepEqual(await brief(ctx, a), ['1 WHATSAPP_REQUEST VESTED', '2 CREDIT VESTED']);
      });
    },
  },
  {
    name: 'unused reward credit ends on its date; bought credit is never touched',
    async run(ctx) {
      const a = await referrer(ctx);
      await placed(ctx, a, 'ACTIVE');
      await refresh(ctx, a);
      // Reward credit is spent oldest first. Both rewards came in one go here, and then a random id decides, so make one older.
      await ctx.admin.query("update public.plug_rewards set vested_at = vested_at - interval '1 day' where user_id = $1 and step = 1", [a.userId]);
      const add = (type, n) => ctx.admin.query("select public.credit_ledger_apply($1, 'buyer', $2, $3, 'For this test', $4)", [a.userId, type, n, `${type}:${a.userId}`]);
      await add('grant', 70000);
      await add('spend', 25000);
      await ctx.admin.query("update public.plug_rewards set expires_at = now() - interval '1 minute' where user_id = $1 and status = 'VESTED'", [a.userId]);
      assert.equal((await run(ctx)).failed, 0);
      await run(ctx);
      assert.deepEqual((await rewards(ctx, a)).map((r) => [r.step, r.status, r.used_minor]), [[1, 'USED', 20000], [2, 'EXPIRED', 5000]]);
      assert.equal(await wallet(ctx, a), 70000);
      await refresh(ctx, a);
      assert.equal((await rewards(ctx, a)).length, 2, 'an ended reward is not given again');
    },
  },
  {
    name: 'the new person gets nothing by default, and once when the setting is above 0',
    async run(ctx) {
      const a = await referrer(ctx);
      const f = await person(ctx);
      await attach(ctx, f, a.code);
      await verify(ctx, f);
      await check(ctx, f);
      assert.equal(await wallet(ctx, f), 0);
      await withSetting(ctx, 'plug_invitee_bonus', 15000, async () => {
        await check(ctx, f);
        await check(ctx, f);
      });
      assert.equal(await wallet(ctx, f), 15000);
      assert.deepEqual(await brief(ctx, f), ['0 CREDIT VESTED']);
    },
  },
  {
    name: 'amounts follow the settings, and a reward keeps the value it had when it was given',
    async run(ctx) {
      const a = await referrer(ctx);
      await placed(ctx, a, 'ACTIVE');
      await withSetting(ctx, 'plug_step2_credit', 45000, () => refresh(ctx, a));
      await refresh(ctx, a);
      const two = (await rewards(ctx, a)).find((r) => r.step === 2);
      assert.deepEqual([two.amount_minor, two.value_minor], [45000, 45000]);
      const b = await referrer(ctx);
      await placed(ctx, b, 'ACTIVE');
      await withSetting(ctx, 'plug_step2_credit', 0, () => refresh(ctx, b));
      assert.deepEqual(await brief(ctx, b), ['1 WHATSAPP_REQUEST VESTED']);
      await plugOff(ctx);
    },
  },
];
