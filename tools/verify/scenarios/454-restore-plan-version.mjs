import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Plan versions: restoring an old one publishes it as new for new purchases only; the live check counts plans';

const WHY = 'agreed with the owner';
const versions = async (ctx, who, plan) => (await club.one(ctx, who, 'select public.admin_plan_versions() as r', [])).filter((v) => v.plan_id === plan);
const restore = (ctx, who, plan, version, base, why = WHY) =>
  club.one(ctx, who, 'select public.admin_restore_plan_version($1, $2, $3, $4) as r', [plan, version, base, why]);
const publish = (ctx, who, plan, base, price, limits) =>
  club.one(ctx, who, 'select public.admin_publish_plan($1, $2, $3, $4::jsonb, $5) as r', [plan, base, price, JSON.stringify(limits), WHY]);

export const tests = [
  {
    name: 'a restored version has the old price and allowances, checkout charges it, and a plan already bought keeps its own',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      for (const [plan, field] of [['plan_buyer_starter', 'requestsPerMonth'], ['plan_vendor_pro', 'leadAlertsPerMonth']]) {
        const [old] = await versions(ctx, sup, plan);
        assert.equal(old.current, true);
        const changed = await publish(ctx, sup, plan, old.version, old.price_minor + 100000, { [field]: old.limits[field] - 1 });
        const user = (await club.buyer(ctx)).userId;
        const bought = (await ctx.admin.query("select public.plan_apply($1, $2, 1, '{\"term_minor\":1,\"paid_minor\":1}'::jsonb, null) as r", [user, plan])).rows[0].r;
        const held = async () => (await ctx.admin.query('select s.version, v.limits from public.subscriptions s join public.plan_versions v on v.plan_id = s.plan_id and v.version = s.version where s.id = $1', [bought.subscription_id])).rows[0];
        const before = await held();
        const done = await restore(ctx, sup, plan, old.version, changed.version);
        assert.deepEqual([done.changed, done.version], [true, changed.version + 1]);
        const [now, mid] = await versions(ctx, sup, plan);
        assert.deepEqual([now.version, now.price_minor, now.limits], [changed.version + 1, old.price_minor, old.limits]);
        assert.match(now.note, new RegExp(`^Restored version ${old.version}: ${WHY}`));
        assert.deepEqual([mid.version, mid.current], [changed.version, false]);
        assert.deepEqual(await held(), before);
        const price = (await ctx.admin.query('select public.plan_checkout_price($1) as p', [plan])).rows[0].p;
        assert.equal(price, old.price_minor);
      }
      const log = await ctx.admin.query("select payload from public.audit_log where action = 'plan_version_restored' and actor = $1", [sup.userId]);
      assert.equal(log.rowCount, 2);
      assert.equal(log.rows[0].payload.reason, WHY);
    },
  },
  {
    name: 'a version keeps the price really charged; one from before prices were kept restores allowances at today’s price',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const [now] = await versions(ctx, sup, 'plan_vendor_pro');
      // The price is a setting and can change without a new version.
      await club.one(ctx, sup, "select public.admin_set_payment_price('vendor_pro_price_minor', 620000, $1) as r", [WHY]);
      const next = await publish(ctx, sup, 'plan_vendor_pro', now.version, 700000, {});
      assert.equal((await versions(ctx, sup, 'plan_vendor_pro')).find((v) => v.version === now.version).price_minor, 620000);
      await ctx.admin.query("update public.plan_versions set charged_minor = null, price_minor = 0 where plan_id = 'plan_vendor_pro' and version = $1", [now.version]);
      assert.equal((await versions(ctx, sup, 'plan_vendor_pro')).find((v) => v.version === now.version).price_minor, null);
      await publish(ctx, sup, 'plan_vendor_pro', next.version, 700000, { maxStates: 2 });
      await restore(ctx, sup, 'plan_vendor_pro', now.version, next.version + 1);
      const [after] = await versions(ctx, sup, 'plan_vendor_pro');
      assert.deepEqual([after.price_minor, after.limits], [700000, now.limits]);
    },
  },
  {
    name: 'a free plan is restored without a price; the figures on sale already change nothing',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const [old] = await versions(ctx, sup, 'plan_buyer_free');
      const changed = await publish(ctx, sup, 'plan_buyer_free', old.version, old.price_minor, { requestsPerMonth: old.limits.requestsPerMonth + 1 });
      await restore(ctx, sup, 'plan_buyer_free', old.version, changed.version);
      const [now] = await versions(ctx, sup, 'plan_buyer_free');
      assert.deepEqual([now.price_minor, now.limits], [old.price_minor, old.limits]);
      assert.equal((await restore(ctx, sup, 'plan_buyer_free', old.version, now.version)).changed, false);
    },
  },
  {
    name: 'only a super admin restores, with a note of 10 characters, on the version they looked at',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const [now, old] = await versions(ctx, sup, 'plan_buyer_starter');
      for (const role of ['admin_finance', 'admin_operations', 'admin_support', 'admin_readonly']) {
        await assert.rejects(async () => restore(ctx, await club.staff(ctx, role), 'plan_buyer_starter', old.version, now.version), /permission_denied/);
      }
      const buyer = await club.buyer(ctx);
      await assert.rejects(() => restore(ctx, buyer, 'plan_buyer_starter', old.version, now.version), /permission_denied/);
      await assert.rejects(() => versions(ctx, buyer, 'plan_buyer_starter'), /permission_denied/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_plan_versions()')), /permission denied/);
      await assert.rejects(() => restore(ctx, sup, 'plan_buyer_starter', old.version, now.version, 'too short'), /reason_required/);
      await assert.rejects(() => restore(ctx, sup, 'plan_buyer_starter', old.version, old.version), /version_conflict/);
      await assert.rejects(() => restore(ctx, sup, 'plan_buyer_starter', 9999, now.version), /plan_unknown/);
    },
  },
  {
    name: 'the live check in the docs counts plans by mode; an old plan with no price keeps working and one past its end moves on',
    async run(ctx) {
      const doc = readFileSync(new URL('../../../docs/PLANS_AND_CREDITS.md', import.meta.url), 'utf8');
      const sql = /## Existing plans[\s\S]*?```sql\r?\n([\s\S]*?)```/.exec(doc)[1];
      const count = async () => (await ctx.admin.query(sql)).rows.find((r) => r.mode === 'buyer') ?? { paid_plans: 0, no_end_date: 0, no_recorded_price: 0, end_date_in_the_past: 0 };
      const before = await count();
      assert.deepEqual(Object.keys(before).filter((k) => /id|name|phone|email/.test(k.replace('paid_plans', ''))), []);
      const buy = async (money) => {
        const user = (await club.buyer(ctx)).userId;
        const r = (await ctx.admin.query("select public.plan_apply($1, 'plan_buyer_starter', 1, $2::jsonb, null) as r", [user, JSON.stringify(money)])).rows[0].r;
        return { user, id: r.subscription_id };
      };
      const old = await buy({ term_minor: 300000, paid_minor: 300000 });
      await ctx.admin.query('update public.subscriptions set price_paid_minor = null where id = $1', [old.id]);
      const past = await buy({ term_minor: 300000, paid_minor: 300000 });
      await ctx.admin.query("update public.subscriptions set starts_at = now() - interval '40 days', ends_at = now() - interval '1 day' where id = $1", [past.id]);
      const now = await count();
      const diff = (k) => Number(now[k]) - Number(before[k]);
      assert.deepEqual(['paid_plans', 'no_end_date', 'no_recorded_price', 'end_date_in_the_past'].map(diff), [2, 0, 1, 1]);
      const plan = async (user) => (await ctx.admin.query("select (public.ensure_plan_assignment($1, 'buyer')).*", [user])).rows[0];
      assert.equal((await plan(old.user)).id, old.id);
      assert.equal((await plan(past.user)).plan_id, 'plan_buyer_free');
      assert.equal(Number((await count()).end_date_in_the_past), Number(before.end_date_in_the_past));
    },
  },
  cleanup,
];
