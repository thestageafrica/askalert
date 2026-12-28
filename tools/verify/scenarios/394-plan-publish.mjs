import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Admin Plans: a published change is saved, charged at checkout, and refused to everyone but a super admin';

const publish = (ctx, who, plan, base, priceMinor, limits, reason = 'agreed with the owner') =>
  club.one(ctx, who, 'select public.admin_publish_plan($1, $2, $3, $4::jsonb, $5) as r', [plan, base, priceMinor, JSON.stringify(limits), reason]);
const latest = async (ctx, plan) => (await ctx.admin.query('select version, price_minor, limits, features from public.plan_versions where plan_id = $1 order by version desc limit 1', [plan])).rows[0];
const shown = async (ctx) => club.one(ctx, { userId: (await club.buyer(ctx)).userId }, 'select public.public_prices() as r', []);

export const tests = [
  {
    name: 'only a super admin publishes, with a reason, inside the limits and on the version they read',
    async run(ctx) {
      const v = await latest(ctx, 'plan_buyer_starter');
      for (const role of ['admin_finance', 'admin_operations', 'admin_support', 'admin_readonly']) {
        const who = await club.staff(ctx, role);
        await assert.rejects(() => publish(ctx, who, 'plan_buyer_starter', v.version, 400000, {}), /permission_denied/);
      }
      await assert.rejects(async () => publish(ctx, await club.buyer(ctx), 'plan_buyer_starter', v.version, 400000, {}), /permission_denied/);
      const sup = await club.staff(ctx, 'admin_super');
      await assert.rejects(() => publish(ctx, sup, 'plan_buyer_starter', v.version, 400000, {}, 'short'), /reason_required/);
      await assert.rejects(() => publish(ctx, sup, 'plan_buyer_starter', v.version - 1, 400000, {}), /version_conflict/);
      for (const bad of [0, 50, 400050, 100000100]) await assert.rejects(() => publish(ctx, sup, 'plan_buyer_starter', v.version, bad, {}), /out_of_bounds/);
      await assert.rejects(() => publish(ctx, sup, 'plan_buyer_free', v.version, 100000, {}), /out_of_bounds|version_conflict/);
      for (const bad of [{ requestsPerMonth: 0 }, { requestsPerMonth: 2.5 }, { requestsPerMonth: '9' }, { bookingFeeWaived: true }]) {
        await assert.rejects(() => publish(ctx, sup, 'plan_buyer_starter', v.version, 300000, bad), /out_of_bounds/);
      }
      assert.equal((await latest(ctx, 'plan_buyer_starter')).version, v.version);
    },
  },
  {
    name: 'a published price and allowance are saved, are what checkout and the public page read, and are recorded',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const v = await latest(ctx, 'plan_buyer_starter');
      assert.equal((await publish(ctx, sup, 'plan_buyer_starter', v.version, 300000, { requestsPerMonth: 6 })).changed, false);
      await publish(ctx, sup, 'plan_buyer_starter', v.version, 400000, { requestsPerMonth: 9 });
      const next = await latest(ctx, 'plan_buyer_starter');
      assert.deepEqual([next.version, next.price_minor, next.limits.requestsPerMonth, next.limits.vendorsPerRequest], [v.version + 1, 400000, 9, v.limits.vendorsPerRequest]);
      assert.match(next.features.summary, /^9 requests/);
      assert.equal((await ctx.admin.query("select (value #>> '{}')::int as n from public.app_settings where key = 'buyer_starter_price_minor'")).rows[0].n, 400000);
      assert.deepEqual([(await shown(ctx)).buyer_starter_price_minor, (await shown(ctx)).buyer_starter_requests], [400000, 9]);
      const keys = (await ctx.admin.query('select key from public.price_changes where changed_by = $1 order by id', [sup.userId])).rows.map((r) => r.key);
      assert.deepEqual(keys, ['plan_price:plan_buyer_starter', 'buyer_starter_requests']);
      // A price set on the payment settings page shows too.
      await club.one(ctx, sup, "select public.admin_set_payment_price('buyer_starter_price_minor', 350000, 'agreed with the owner') as r", []);
      assert.equal((await shown(ctx)).buyer_starter_price_minor, 350000);
      await publish(ctx, sup, 'plan_buyer_starter', next.version, 300000, { requestsPerMonth: 6 });
    },
  },
  {
    name: 'vendor coverage limits are saved; the Pro price is compared with what checkout charges',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const free = await latest(ctx, 'plan_vendor_free');
      await publish(ctx, sup, 'plan_vendor_free', free.version, 0, { maxServiceAreas: 5, maxStates: 2, allowStatewide: true, leadAlertsPerMonth: 25 });
      const next = await latest(ctx, 'plan_vendor_free');
      assert.deepEqual([next.limits.maxServiceAreas, next.limits.maxCoverageLocations, next.limits.maxStates, next.limits.allowStatewide, next.limits.leadAlertsPerMonth, next.limits.chatMessages], [5, 5, 2, true, 25, 60]);
      assert.match(next.features.summary, /25 WhatsApp lead alerts/);
      const pro = await latest(ctx, 'plan_vendor_pro');
      assert.equal((await publish(ctx, sup, 'plan_vendor_pro', pro.version, 500000, {})).changed, false);
      await publish(ctx, sup, 'plan_vendor_free', next.version, 0, { maxServiceAreas: 3, maxStates: 1, allowStatewide: false, leadAlertsPerMonth: 20 });
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(club.migration('20261211000368_plan_publish', true));
      assert.equal((await ctx.admin.query("select to_regprocedure('public.admin_publish_plan(text,integer,integer,jsonb,text)') as f")).rows[0].f, null);
      assert.ok((await shown(ctx)).buyer_starter_price_minor > 0);
      await ctx.admin.query(club.migration('20261211000368_plan_publish', false));
    },
  },
  cleanup,
];
