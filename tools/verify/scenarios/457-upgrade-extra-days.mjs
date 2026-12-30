import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Upgrades: unused value above the new price becomes whole extra days at the new plan’s daily rate';

const NAME = '20261211000397_upgrade_extra_days';
// Migration 486 changed the same function later, so it comes off first and goes back last.
const LATER = '20261211000486_plug_plan_rewards';
const WHY = 'agreed with the owner';
const quote = (ctx, who, plan, months = 1) => club.one(ctx, who, 'select public.my_plan_quote($1, $2) as r', [plan, months]);
const upgrade = (ctx, who, plan, months = 1) => club.one(ctx, who, 'select public.buyer_apply_covered_upgrade($1, $2) as r', [plan, months]);
const lagos = (iso) => Date.parse(`${new Date(Date.parse(iso) + 3600000).toISOString().slice(0, 10)}T00:00:00Z`);
const days = (a, b) => Math.round((lagos(b) - lagos(a)) / 86400000);
const sub = async (ctx, id) => (await ctx.admin.query('select * from public.subscriptions where id = $1', [id])).rows[0];
/** A Starter worth `value` with `left` of `total` days to go. */
async function holder(ctx, left, total, value) {
  const who = await club.buyer(ctx);
  const r = (await ctx.admin.query("select public.plan_apply($1, 'plan_buyer_starter', 6, $2::jsonb, null) as r", [who.userId, JSON.stringify({ term_minor: value, paid_minor: value })])).rows[0].r;
  await ctx.admin.query('update public.subscriptions set starts_at = now() - make_interval(days => $2), ends_at = now() + make_interval(days => $3) where id = $1', [r.subscription_id, total - left, left]);
  return who;
}
let small;

export const tests = [
  {
    name: 'the days are the leftover value over the daily rate, rounded down, added to the end date and shown in the breakdown',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      small = (await club.one(ctx, sup, 'select public.admin_save_plan(null, $1::jsonb, $2) as r', [JSON.stringify({ mode: 'buyer', name: 'Compact', ladder_rank: 2, price_minor: 400000 }), WHY])).id;
      // [days left, total days, value, months, the price of the term]
      for (const [left, total, value, months, term] of [[100, 180, 1800000, 1, 400000], [100, 180, 1800000, 2, 760000], [150, 180, 1620000, 1, 400000], [41, 180, 1800000, 1, 400000]]) {
        const who = await holder(ctx, left, total, value);
        const credit = Math.floor((value * left) / total / 100) * 100;
        const q = await quote(ctx, who, small, months);
        // A term ends on the same day of the month, or on the last day of a shorter month: 29 December and 2 months is 28 February, not 1 March.
        const base = new Date(q.starts_at);
        const day = base.getUTCDate();
        base.setUTCMonth(base.getUTCMonth() + months);
        if (base.getUTCDate() !== day) base.setUTCDate(0);
        const termDays = days(q.starts_at, base.toISOString());
        const extra = Math.floor(((credit - term) * termDays) / term);
        assert.deepEqual([q.kind, q.term_minor, q.credit_minor, q.payable_minor, q.extra_days], ['upgrade', term, term, 0, extra]);
        assert.equal(days(q.starts_at, q.ends_at), termDays + extra);
      }
    },
  },
  {
    name: 'less than one day of value adds nothing, and when there is still something to pay there are no extra days',
    async run(ctx) {
      const tiny = await quote(ctx, await holder(ctx, 180, 180, 401000), small);
      assert.deepEqual([tiny.payable_minor, tiny.extra_days, tiny.term_value_minor], [0, 0, 400000]);
      const exact = await quote(ctx, await holder(ctx, 180, 180, 400000), small);
      assert.deepEqual([exact.payable_minor, exact.extra_days], [0, 0]);
      const pays = await quote(ctx, await holder(ctx, 90, 180, 600000), small);
      assert.deepEqual([pays.credit_minor, pays.payable_minor, pays.extra_days], [300000, 100000, 0]);
      const fresh = await quote(ctx, await club.buyer(ctx), small);
      assert.deepEqual([fresh.kind, fresh.extra_days], ['new', 0]);
    },
  },
  {
    name: 'the upgrade keeps the days once, tells the person on the receipt and in the history, and a later upgrade counts them',
    async run(ctx) {
      const who = await holder(ctx, 100, 180, 1800000);
      const q = await quote(ctx, who, small);
      const done = await upgrade(ctx, who, small);
      const row = await sub(ctx, done.subscription_id);
      assert.deepEqual([row.extra_days, row.term_value_minor, row.price_paid_minor], [q.extra_days, q.term_value_minor, 0]);
      assert.ok(q.extra_days > 30);
      assert.equal(days(row.starts_at.toISOString(), row.ends_at.toISOString()), days(q.starts_at, q.ends_at));
      await assert.rejects(() => upgrade(ctx, who, small), /payment_needed/);
      const receipts = (await ctx.admin.query("select body, email_status from public.plan_notices where user_id = $1 and kind = 'receipt'", [who.userId])).rows;
      assert.equal(receipts.length, 1);
      assert.match(receipts[0].body, new RegExp(`Extra days from your old plan: ${q.extra_days}\\.`));
      assert.equal(receipts[0].email_status, 'queued');
      const hub = await club.one(ctx, who, "select public.my_plan_hub('buyer') as r", []);
      assert.match(hub.history[0].item, new RegExp(`Extra days from your old plan: ${q.extra_days}$`));
      // Nothing was used yet, so the whole value (to within a day) is still there for the next step up.
      const left = (await ctx.admin.query("select public.plan_upgrade_credit($1, 'buyer') as c", [who.userId])).rows[0].c;
      assert.ok(left <= 1000000 && left > 1000000 - 400000 / 28 - 100, String(left));
    },
  },
  {
    name: 'the migration rolls back and goes on again',
    async run(ctx) {
      await ctx.admin.query(club.migration(LATER, true));
      await ctx.admin.query(club.migration(NAME, true));
      const q = await quote(ctx, await holder(ctx, 100, 180, 1800000), small);
      assert.equal('extra_days' in q, false);
      await ctx.admin.query(club.migration(NAME, false));
      await ctx.admin.query(club.migration(LATER, false));
      assert.ok((await quote(ctx, await holder(ctx, 100, 180, 1800000), small)).extra_days > 0);
    },
  },
  cleanup,
];
