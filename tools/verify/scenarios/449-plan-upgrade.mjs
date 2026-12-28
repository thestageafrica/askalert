import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Plans: upgrading takes off the unused days, never more than the new price; a lower plan waits';

const quote = (ctx, who, plan, months = 1) => club.one(ctx, who, 'select public.my_plan_quote($1, $2) as r', [plan, months]);
const apply = async (ctx, user, plan, months, money) =>
  (await ctx.admin.query('select public.plan_apply($1, $2, $3, $4::jsonb, null) as r', [user, plan, months, JSON.stringify(money)])).rows[0].r;
const rows = async (ctx, user) => (await ctx.admin.query(
  "select * from public.subscriptions where user_id = $1 and plan_id not in ('plan_buyer_free', 'plan_vendor_free') order by created_at, starts_at", [user])).rows;
/** A Starter bought `gone` days ago for `total` days, worth `value`. */
async function holder(ctx, gone, total, value) {
  const who = await club.buyer(ctx);
  const r = await apply(ctx, who.userId, 'plan_buyer_starter', 1, { term_minor: value, paid_minor: value });
  await ctx.admin.query('update public.subscriptions set starts_at = now() - make_interval(days => $2), ends_at = now() + make_interval(days => $3) where id = $1',
    [r.subscription_id, gone, total - gone]);
  return who;
}
const addPlan = async (ctx, name, rank, price) => {
  const sup = await club.staff(ctx, 'admin_super');
  return (await club.one(ctx, sup, 'select public.admin_save_plan(null, $1::jsonb, $2) as r',
    [JSON.stringify({ mode: 'buyer', name, ladder_rank: rank, price_minor: price }), 'agreed with the owner'])).id;
};

export const tests = [
  {
    name: 'after 10 of 30 days, after 29 days and inside a 3-month term',
    async run(ctx) {
      const big = await addPlan(ctx, 'Plus', 2, 900000);
      for (const [gone, total, value, credit] of [[10, 30, 300000, 200000], [29, 30, 300000, 10000], [30, 90, 810000, 540000]]) {
        const q = await quote(ctx, await holder(ctx, gone, total, value), big);
        assert.deepEqual([q.kind, q.credit_minor, q.payable_minor], ['upgrade', credit, 900000 - credit]);
        assert.ok(Math.abs(Date.parse(q.starts_at) - Date.now()) < 120000);
      }
    },
  },
  {
    name: 'the upgrade starts now, marks the old plan upgraded, and counts start afresh',
    async run(ctx) {
      const who = await holder(ctx, 10, 30, 300000);
      await ctx.admin.query("insert into public.usage_events (user_id, mode, type, units, est_cost_minor, created_at) values ($1, 'buyer', 'request', 1, 0, now() - interval '1 second')", [who.userId]);
      const inv = await club.one(ctx, who, "select public.create_payment_invoice('plan', '{\"plan_id\":\"plan_buyer_plus\"}'::jsonb, 'buyer') as r", []);
      assert.equal(inv.breakdown.upgrade_credit_minor, 200000);
      await ctx.admin.query("update public.payments set status = 'paid', paid_at = now() where id = $1", [inv.payment_id]);
      await ctx.admin.query('select public.service_confirm_plan_payment($1)', [inv.payment_id]);
      const [old, next] = await rows(ctx, who.userId);
      assert.equal(old.status, 'upgraded');
      assert.ok(Math.abs(old.ends_at - Date.now()) < 120000);
      assert.deepEqual([next.plan_id, next.status, next.replaced_id, next.upgrade_credit_minor, next.term_value_minor], ['plan_buyer_plus', 'active', old.id, 200000, 900000]);
      assert.equal((await ctx.admin.query("select public.usage_count_for_meter($1, 'buyer', 'request') as n", [who.userId])).rows[0].n, 0);
    },
  },
  {
    name: 'when the credit covers the new price nothing is paid, and it cannot be taken twice',
    async run(ctx) {
      const small = await addPlan(ctx, 'Extra', 4, 500000);
      const who = await holder(ctx, 30, 90, 810000);
      const q = await quote(ctx, who, small);
      assert.deepEqual([q.credit_minor, q.payable_minor, q.total_minor], [500000, 0, 0]);
      await assert.rejects(() => club.one(ctx, who, "select public.create_payment_invoice('plan', $1::jsonb, 'buyer') as r", [JSON.stringify({ plan_id: small })]), /nothing_to_pay/);
      const run = () => club.one(ctx, who, 'select public.buyer_apply_covered_upgrade($1, 1) as r', [small]);
      assert.equal((await run()).status, 'active');
      await assert.rejects(run, /payment_needed/);
      assert.deepEqual((await rows(ctx, who.userId)).map((r) => [r.plan_id, r.status, r.price_paid_minor]),
        [['plan_buyer_starter', 'upgraded', 810000], [small, 'active', 0]]);
    },
  },
  {
    name: 'a lower plan is scheduled for the end of the term with no credit; a renewal waiting counts in full',
    async run(ctx) {
      const who = await holder(ctx, 10, 30, 300000);
      await apply(ctx, who.userId, 'plan_buyer_starter', 1, { term_minor: 300000, paid_minor: 300000 });
      assert.equal((await quote(ctx, who, 'plan_buyer_plus')).credit_minor, 500000);
      await apply(ctx, who.userId, 'plan_buyer_plus', 1, { term_minor: 900000, paid_minor: 400000 });
      assert.deepEqual((await rows(ctx, who.userId)).map((r) => r.status), ['upgraded', 'upgraded', 'active']);
      const down = await quote(ctx, who, 'plan_buyer_starter');
      assert.deepEqual([down.kind, down.credit_minor], ['change', 0]);
      const current = (await rows(ctx, who.userId)).at(-1);
      assert.equal(Date.parse(down.starts_at), +current.ends_at);
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(club.migration('20261211000372_plan_upgrade', true));
      await assert.rejects(async () => quote(ctx, await club.buyer(ctx), 'plan_buyer_starter'), /does not exist/);
      await ctx.admin.query(club.migration('20261211000372_plan_upgrade'));
      assert.equal((await quote(ctx, await holder(ctx, 10, 30, 300000), 'plan_buyer_plus')).credit_minor, 200000);
    },
  },
  cleanup,
];
