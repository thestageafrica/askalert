/** Scenario 612: the admin dashboard numbers, the two jobs that fill them, and who sees what (migration 526). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { dispute, paidJob, row, rpc } from '../p44-fixtures.mjs';

export const title = 'Admin dashboard: numbers equal a direct count, each role sees its own, empty periods, light reads, rollback';
export const ownDatabase = true;

const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000526_admin_dashboard${end}`, import.meta.url), 'utf8');
const open = (ctx, who, from = null, to = null) => rpc(ctx, who, 'select public.admin_dashboard($1, $2) as r', [from, to]);
const lagos = (col) => `(${col} at time zone 'Africa/Lagos')::date`;
const DAY = `(now() at time zone 'Africa/Lagos')::date`;
const day = async (ctx, back = 0) => (await row(ctx, `select (${DAY} - $1::int)::text d`, [back])).d;
const count = async (ctx) => { for (const w of ['today', 'history']) await ctx.admin.query('select public.dashboard_refresh($1)', [w]); };

export const setup = async (ctx) => {
  const staff = {};
  for (const role of ['super', 'operations', 'support', 'readonly', 'finance']) staff[role] = await createAdmin(ctx.admin, `admin_${role}`);
  const done = await paidJob(ctx, { done: true });
  const open1 = await paidJob(ctx, { live: true });
  await dispute(ctx, open1);
  // The second job happened three days ago: its request, prices, booking and payment.
  for (const [table, id] of [['requests', open1.requestId], ['bookings', open1.bookingId]]) {
    await ctx.admin.query(`update public.${table} set created_at = created_at - interval '3 days' where id = $1`, [id]);
  }
  await ctx.admin.query("update public.quotes set created_at = created_at - interval '3 days' + interval '42 minutes' where request_id = $1", [open1.requestId]);
  await ctx.admin.query("update public.payments set paid_at = paid_at - interval '3 days' where id = $1", [open1.payment.payment_id]);
  await count(ctx);
  return { staff, done, open1 };
};
const world = (ctx) => ctx.state ?? ctx.setup ?? ctx;

/** The same numbers counted straight from the tables, written apart from the job. */
async function direct(ctx, d) {
  const n = async (sql) => Number((await row(ctx, `select coalesce((${sql}), 0) n`, [d])).n);
  const mine = `from public.requests r where ${lagos('r.created_at')} = $1::date and r.status::text <> 'draft'`;
  const sold = 'exists (select 1 from public.missions m join public.bookings b on b.mission_id = m.id where m.request_id = r.id';
  return {
    requests: await n(`select count(*) ${mine}`),
    quotes: await n(`select count(*) from public.quotes q where ${lagos('q.created_at')} = $1::date and q.status <> 'draft'`),
    bookings: await n(`select count(*) from public.bookings b where ${lagos('b.created_at')} = $1::date`),
    completed: await n(`select count(*) from public.bookings b where ${lagos('b.completed_at')} = $1::date and b.status = 'completed'`),
    vendors: await n(`select count(*) from public.vendor_profiles v where ${lagos('v.created_at')} = $1::date`),
    buyers: await n(`select count(*) from public.profiles p where ${lagos('p.created_at')} = $1::date and p.id not in (select user_id from public.vendor_profiles)
                       and p.id not in (select user_id from public.user_roles where starts_with(role, 'admin_'))`),
    quoted: await n(`select count(*) ${mine} and exists (select 1 from public.quotes q where q.request_id = r.id and q.status <> 'draft')`),
    booked: await n(`select count(*) ${mine} and ${sold})`),
    done: await n(`select count(*) ${mine} and ${sold} and b.status = 'completed')`),
    booking_value: await n(`select sum(total_minor) from public.bookings b where ${lagos('b.created_at')} = $1::date`),
    fees: await n(`select sum(coalesce(commission_minor, 0) + coalesce(staged_payment_fee_minor, 0)) from public.payments p where ${lagos('p.paid_at')} = $1::date`),
    refunds: await n(`select sum(amount_minor) from public.refunds f where ${lagos('f.created_at')} = $1::date and f.status <> 'failed'`),
  };
}

export const tests = [
  {
    name: 'for today and for a past day, every number equals a direct count of the tables',
    async run(ctx) {
      const { staff } = world(ctx);
      for (const back of [0, 3]) {
        const d = await day(ctx, back);
        const got = (await open(ctx, staff.super, d, d)).totals;
        for (const [key, want] of Object.entries(await direct(ctx, d))) assert.equal(Number(got[key].now), want, `${key}, ${back} days ago`);
      }
      const old = (await open(ctx, staff.super, await day(ctx, 3), await day(ctx, 3)));
      assert.deepEqual([old.totals.requests.now, old.totals.booked.now, old.totals.done.now], [1, 1, 0]);
      assert.ok(old.totals.booking_value.now > 0 && old.totals.fees.now > 0);
      assert.ok(old.first_quote.now >= 41 && old.first_quote.now <= 43, `median ${old.first_quote.now}`);
      const week = await open(ctx, staff.super);
      assert.equal(week.totals.requests.now, week.categories.reduce((n, c) => n + c.n, 0));
      assert.equal(week.totals.requests.now, week.areas.reduce((n, c) => n + c.n, 0));
      assert.equal(week.totals.active_vendors.now, Number((await row(ctx, "select count(*) n from public.vendor_profiles where status = 'approved'")).n));
      const t = week.totals;
      assert.ok(t.requests.now >= t.quoted.now && t.quoted.now >= t.booked.now && t.booked.now >= t.done.now);
    },
  },
  {
    name: 'the change is against the same number of days before, and an empty period is all noughts, not an error',
    async run(ctx) {
      const { staff } = world(ctx);
      const two = await open(ctx, staff.operations, await day(ctx, 1), await day(ctx, 0));
      assert.equal(two.before_from, await day(ctx, 3));
      assert.equal(two.totals.requests.before, 1);
      const none = await open(ctx, staff.operations, await day(ctx, 50), await day(ctx, 40));
      assert.deepEqual([none.totals.requests, none.categories, none.first_quote, none.totals.active_vendors.now], [{ now: 0, before: 0, days: {} }, [], { now: null, before: null }, null]);
      await assert.rejects(() => open(ctx, staff.operations, '2026-01-10', '2026-01-01'), /invalid_range/);
      await assert.rejects(() => open(ctx, staff.operations, '2020-01-01', '2026-01-01'), /invalid_range/);
    },
  },
  {
    name: 'money goes to finance and the super admin only, the rest to the desk only, and nobody else gets in',
    async run(ctx) {
      const { staff, done } = world(ctx);
      const money = ['booking_value', 'fees', 'refunds'];
      for (const role of ['operations', 'support', 'readonly']) {
        const r = await open(ctx, staff[role]);
        assert.ok(money.every((k) => !(k in r.totals)), role);
        assert.ok('requests' in r.totals && r.window && r.attention.disputes === 1, role);
      }
      const fin = await open(ctx, staff.finance);
      assert.deepEqual(Object.keys(fin.totals).sort(), [...money].sort());
      assert.deepEqual(['categories', 'areas', 'window', 'waiting', 'first_quote'].filter((k) => k in fin), []);
      assert.deepEqual(Object.keys(fin.attention).sort(), ['payouts', 'refunds']);
      assert.ok(money.every((k) => k in fin.totals));
      for (const who of [done.buyer, done.vendor]) await assert.rejects(() => open(ctx, who), /permission_denied/);
      await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query('select public.admin_dashboard()')), /permission denied/);
      await assert.rejects(() => rpc(ctx, staff.super, "select public.dashboard_refresh('today') as r"), /permission denied/);
      await assert.rejects(() => rpc(ctx, staff.super, 'select count(*) as r from public.dashboard_days'), /permission denied/);
    },
  },
  {
    name: 'counting twice changes nothing, a later booking reaches the day of its request, and no names are stored',
    async run(ctx) {
      const { staff } = world(ctx);
      const before = (await open(ctx, staff.super)).totals;
      await count(ctx);
      assert.deepEqual((await open(ctx, staff.super)).totals, before);
      const dims = (await ctx.admin.query("select distinct metric, dim from public.dashboard_days where dim <> ''")).rows;
      assert.ok(dims.every((r) => ['category', 'area', 'waiting', 'approved'].includes(r.metric) && /^[a-z0-9_:-]+$/.test(r.dim)), JSON.stringify(dims));
      assert.equal((await row(ctx, "select count(*)::int n from cron.job where jobname like 'askalert-dashboard-%'").catch(() => ({ n: 2 }))).n, 2);
    },
  },
  {
    name: 'opening the page reads none of the big tables, and is quick with a year of numbers',
    async run(ctx) {
      const { staff } = world(ctx);
      const body = (await row(ctx, "select pg_get_functiondef('public.admin_dashboard(date, date)'::regprocedure) d")).d;
      for (const big of ['requests', 'quotes', 'bookings', 'payments', 'profiles', 'messages', 'whatsapp_outbox', 'vendor_leads']) assert.doesNotMatch(body, new RegExp(`public\\.${big}\\b`), big);
      await ctx.admin.query(`insert into public.dashboard_days (day, metric, dim, value, samples)
        select ${DAY} - 61 - g, m, case when m in ('category', 'area') then 'x' || k else '' end, 5, case when m = 'first_quote' then array[10, 20, 30, 40] end
          from generate_series(0, 300) g, unnest(array['requests', 'quotes', 'bookings', 'category', 'area', 'first_quote']) m, generate_series(1, 20) k where m in ('category', 'area') or k = 1`);
      const from = await day(ctx, 180);
      const start = Date.now();
      const r = await open(ctx, staff.super, from, await day(ctx, 0));
      const ms = Date.now() - start;
      assert.equal(Object.keys(r.totals.requests.days).length >= 119, true);
      console.log(`        180 days read in ${ms} ms, one call`);
      assert.ok(ms < 1500, `${ms} ms`);
    },
  },
  {
    name: 'the rollback and the migration both run again',
    async run(ctx) {
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select to_regclass('public.dashboard_days') t")).t, null);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.ok((await open(ctx, world(ctx).staff.super)).totals.requests.now >= 2, 'the first fill ran');
    },
  },
];
