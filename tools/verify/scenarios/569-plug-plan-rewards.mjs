/** Scenario 569: money off the next plan, the free month, and the rollback. */
import assert from 'node:assert/strict';
import { row, rpc, withSetting } from '../p44-fixtures.mjs';
import { brief, placed, plugOff, plugOn, referrer, refresh, rewards } from '../p45-fixtures.mjs';

export const title = 'Plug Track: plan discount and free month';
export const setup = async (ctx) => { await plugOn(ctx); return {}; };
const quote = (ctx, who, months = 1) => rpc(ctx, who, "select public.my_plan_quote('plan_buyer_starter', $1) as r", [months]);
const buy = (ctx, who) => rpc(ctx, who, "select public.create_payment_invoice('buyer_starter', '{\"months\": 1}'::jsonb, 'buyer') as r");
const discounted = async (ctx) => { const a = await referrer(ctx); await placed(ctx, a, 'CLEARED'); await refresh(ctx, a); return a; };

export const tests = [
  {
    name: 'the discount shows in the quote and on the invoice, and the figures add up',
    async run(ctx) {
      const a = await discounted(ctx);
      const q = await quote(ctx, a);
      assert.deepEqual([q.reward_discount_minor, q.payable_minor], [100000, q.term_minor - q.credit_minor - 100000]);
      const invoice = await buy(ctx, a);
      const b = invoice.breakdown;
      assert.equal(b.reward_discount_minor, 100000);
      assert.equal(b.net_minor + b.vat_minor, invoice.total_minor);
      assert.equal(b.subtotal_minor - b.discount_minor - b.upgrade_credit_minor - b.reward_discount_minor, q.payable_minor);
      assert.equal((await quote(ctx, await referrer(ctx))).reward_discount_minor, 0);
    },
  },
  {
    name: 'it is used when the plan is paid, once, and the plan is worth what was paid',
    async run(ctx) {
      const a = await discounted(ctx);
      const first = await buy(ctx, a);
      const second = await buy(ctx, a);
      assert.equal((await row(ctx, 'select status from public.payments where id = $1', [first.payment_id])).status, 'cancelled');
      assert.ok((await brief(ctx, a)).includes('4 STARTER_DISCOUNT VESTED'), 'an unpaid invoice uses nothing');
      for (let i = 0; i < 2; i++) await ctx.admin.query('select public.service_confirm_payment_verified($1)', [second.payment_id]);
      const w = (await rewards(ctx, a)).find((r) => r.step === 4);
      assert.deepEqual([w.status, w.payment_id], ['USED', second.payment_id]);
      const s = await row(ctx, 'select term_value_minor as value, count(*) over ()::int as n from public.subscriptions where payment_id = $1', [second.payment_id]);
      assert.deepEqual(s, { value: 200000, n: 1 });
      assert.equal((await quote(ctx, a)).reward_discount_minor, 0);
      assert.equal((await row(ctx, "select count(*)::int as n from public.plug_reward_events where reward_id = $1 and event = 'used'", [w.id])).n, 1);
    },
  },
  {
    name: 'a discount larger than the plan still leaves ₦100 to pay',
    async run(ctx) {
      const a = await referrer(ctx);
      await placed(ctx, a, 'CLEARED');
      await withSetting(ctx, 'plug_step4_discount', 2000000, () => withSetting(ctx, 'plug_user_month', 9000000, () => refresh(ctx, a)));
      assert.equal((await quote(ctx, a)).payable_minor, 10000);
    },
  },
  {
    name: 'the free month waits behind a plan already paid for, and can be left out',
    async run(ctx) {
      const a = await referrer(ctx);
      await ctx.admin.query('select public.service_confirm_payment_verified($1)', [(await buy(ctx, a)).payment_id]);
      for (let i = 0; i < 3; i++) await placed(ctx, a, 'CLEARED');
      await refresh(ctx, a);
      const s = (await ctx.admin.query("select status, starts_at, ends_at from public.subscriptions where user_id = $1 and plan_id = 'plan_buyer_starter' order by starts_at", [a.userId])).rows;
      assert.deepEqual(s.map((x) => x.status), ['active', 'scheduled']);
      assert.equal(+s[1].starts_at, +s[0].ends_at);
      const b = await referrer(ctx);
      for (let i = 0; i < 3; i++) await placed(ctx, b, 'CLEARED');
      await withSetting(ctx, 'plug_step5_plan', 1, () => refresh(ctx, b));
      assert.ok(!(await brief(ctx, b)).some((r) => r.includes('STARTER_PLAN')));
    },
  },
  {
    name: 'a free month taken back is noted as a debt, and the plan runs to its end',
    async run(ctx) {
      const a = await referrer(ctx);
      const friends = [];
      for (let i = 0; i < 3; i++) friends.push(await placed(ctx, a, 'CLEARED'));
      await refresh(ctx, a);
      await ctx.admin.query("update public.plug_referrals set status = 'REVERSED' where invitee_user_id = $1", [friends[0].userId]);
      await refresh(ctx, a);
      const w = (await rewards(ctx, a)).find((r) => r.kind === 'STARTER_PLAN');
      assert.deepEqual([w.status, w.debt_minor], ['CLAWED_BACK', 300000]);
      assert.equal((await row(ctx, 'select status from public.subscriptions where id = $1', [w.subscription_id])).status, 'active');
      await placed(ctx, a, 'CLEARED');
      await refresh(ctx, a);
      assert.equal((await rewards(ctx, a)).filter((r) => r.kind === 'STARTER_PLAN').length, 1, 'it was used already');
      await plugOff(ctx);
    },
  },
];
