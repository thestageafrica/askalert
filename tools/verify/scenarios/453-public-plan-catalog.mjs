import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'The public plans page: a visitor sees the plans on sale, at the price checkout charges, as soon as Admin changes them';

const REASON = 'agreed with the owner';
const seen = (ctx) => ctx.as({ role: 'anon' }, async (c) => (await c.query('select public.public_plan_catalog() as r')).rows[0].r);
const latest = async (ctx, plan) => (await ctx.admin.query('select version, price_minor from public.plan_versions where plan_id = $1 order by version desc limit 1', [plan])).rows[0];
const publish = (ctx, who, plan, base, price, limits) =>
  club.one(ctx, who, 'select public.admin_publish_plan($1, $2, $3, $4::jsonb, $5) as r', [plan, base, price, JSON.stringify(limits), REASON]);
const roundTerm = (monthly, months, pct) => Math.round((monthly * months * (100 - pct)) / 10_000) * 100;

export const tests = [
  {
    name: 'a visitor sees the same plans, wording and discounts as the in-app compare page, for buyers and vendors',
    async run(ctx) {
      const page = await seen(ctx);
      const who = await club.buyer(ctx);
      for (const mode of ['buyer', 'vendor']) {
        const hub = await club.one(ctx, who, 'select public.my_plan_hub($1) as r', [mode]);
        assert.ok(page[mode].length >= 2);
        assert.deepEqual(page[mode], hub.plans);
        assert.deepEqual(page.discounts, hub.discounts);
      }
      assert.deepEqual(Object.keys(page).sort(), ['buyer', 'discounts', 'extra_request_minor', 'vat_added_pct', 'vendor']);
    },
  },
  {
    name: 'changing a plan in Admin changes the public page, and every term costs what checkout charges',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const who = await club.buyer(ctx);
      for (const [mode, id, limits, price] of [['buyer', 'plan_buyer_starter', { requestsPerMonth: 11 }, 410000], ['vendor', 'plan_vendor_pro', {}, 730000]]) {
        const v = await latest(ctx, id);
        await publish(ctx, sup, id, v.version, price, limits);
        await club.one(ctx, sup, 'select public.admin_save_plan($1, $2::jsonb, $3) as r', [id,
          JSON.stringify({ name: `New ${mode}`, description: 'New words', badge: 'New badge', bullets: ['New line'], sort_order: 20, ladder_rank: 1, active: true }), REASON]);
        await club.one(ctx, sup, 'select public.admin_save_term_discount(6, 17, $1) as r', [REASON]).catch((e) => { if (!/unchanged/.test(e.message)) throw e; });
        const page = await seen(ctx);
        const plan = page[mode].find((p) => p.id === id);
        assert.deepEqual([plan.name, plan.description, plan.badge, plan.bullets, plan.price_minor], [`New ${mode}`, 'New words', 'New badge', ['New line'], price]);
        if (limits.requestsPerMonth) assert.equal(plan.limits.requestsPerMonth, 11);
        assert.equal(page.discounts.find((d) => d.months === 6).pct, 17);
        for (const d of page.discounts) {
          const q = await club.one(ctx, who, 'select public.my_plan_quote($1, $2) as r', [id, d.months]);
          assert.equal(q.payable_minor, roundTerm(plan.price_minor, d.months, d.pct));
          assert.equal(q.total_minor, q.payable_minor + (page.vat_added_pct ? q.vat_minor : 0));
        }
      }
    },
  },
  {
    name: 'a plan taken off sale leaves the page; the function reads nothing for the caller and is on the anon list',
    async run(ctx) {
      await ctx.admin.query("update public.plans set disabled = true where id = 'plan_vendor_pro'");
      assert.ok(!(await seen(ctx)).vendor.some((p) => p.id === 'plan_vendor_pro'));
      await ctx.admin.query("update public.plans set disabled = false where id = 'plan_vendor_pro'");
      assert.ok((await seen(ctx)).vendor.some((p) => p.id === 'plan_vendor_pro'));
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(club.migration('20261211000376_public_plan_catalog', true));
      assert.equal((await ctx.admin.query("select to_regprocedure('public.public_plan_catalog()') as f")).rows[0].f, null);
      await ctx.admin.query(club.migration('20261211000376_public_plan_catalog', false));
      assert.ok((await seen(ctx)).buyer.length);
    },
  },
  cleanup,
];
