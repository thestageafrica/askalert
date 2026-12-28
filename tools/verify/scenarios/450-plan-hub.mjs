import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Plans and credits screen: one read per side, own purchases only, wallets never mixed';

const hub = (ctx, who, mode = 'buyer') => club.one(ctx, who, 'select public.my_plan_hub($1) as r', [mode]);
const apply = async (ctx, user, plan, months, money, payment = null) =>
  (await ctx.admin.query('select public.plan_apply($1, $2, $3, $4::jsonb, $5) as r', [user, plan, months, JSON.stringify(money), payment])).rows[0].r;

export const tests = [
  {
    name: 'a free user sees the catalogue, the discounts and no end reminder; signed-out visitors are refused',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const h = await hub(ctx, who);
      assert.deepEqual([h.current.free, h.ended, h.waiting, h.history, h.renew_window_days], [true, null, [], [], 7]);
      assert.deepEqual(h.plans.map((p) => [p.id, p.price_minor, p.badge]), [['plan_buyer_free', 0, ''], ['plan_buyer_starter', 300000, 'Most popular']]);
      assert.deepEqual(h.discounts.map((d) => d.pct), [0, 5, 10, 10, 10, 10]);
      assert.match(h.next_reset_at, /-01T00:00:00/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query("select public.my_plan_hub('buyer')")), /permission denied/);
      await assert.rejects(() => hub(ctx, who, 'admin'), /mode_invalid/);
    },
  },
  {
    name: 'a purchase shows its dates and receipt to its owner only, and the other side stays separate',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const inv = await club.one(ctx, who, "select public.create_payment_invoice('buyer_starter', '{\"months\":3}'::jsonb, 'buyer') as r", []);
      await ctx.admin.query("update public.payments set status = 'paid', paid_at = now() where id = $1", [inv.payment_id]);
      await ctx.admin.query('select public.service_confirm_plan_payment($1)', [inv.payment_id]);
      const h = await hub(ctx, who);
      assert.deepEqual([h.current.plan_id, h.current.free, h.current.term_months, h.current.in_grace], ['plan_buyer_starter', false, 3, false]);
      assert.equal(h.limits.requestsPerMonth, 6);
      assert.equal(h.history.length, 1);
      assert.ok(h.history[0].receipt_number);
      assert.ok(h.history[0].amount_minor >= inv.total_minor);
      const v = await hub(ctx, who, 'vendor');
      assert.deepEqual([v.current.plan_id, v.history], ['plan_vendor_free', []]);
      assert.deepEqual((await hub(ctx, await club.buyer(ctx))).history, []);
      await apply(ctx, who.userId, 'plan_buyer_starter', 1, { term_minor: 300000, paid_minor: 300000 });
      assert.deepEqual((await hub(ctx, who)).waiting.map((w) => w.name.length > 0), [true]);
    },
  },
  {
    name: 'an ended plan names the day it ended and falls back to the free allowance',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const r = await apply(ctx, who.userId, 'plan_buyer_starter', 1, { term_minor: 300000, paid_minor: 300000 });
      await ctx.admin.query("update public.subscriptions set starts_at = now() - interval '32 days', ends_at = now() - interval '1 day' where id = $1", [r.subscription_id]);
      const h = await hub(ctx, who);
      assert.deepEqual([h.current.plan_id, h.ended.plan_id, h.limits.requestsPerMonth], ['plan_buyer_free', 'plan_buyer_starter', 2]);
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(club.migration('20261211000373_plan_hub', true));
      const who = await club.buyer(ctx);
      await assert.rejects(() => hub(ctx, who), /does not exist/);
      await ctx.admin.query(club.migration('20261211000373_plan_hub'));
      assert.equal((await hub(ctx, who)).mode, 'buyer');
    },
  },
  cleanup,
];
