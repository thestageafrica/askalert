import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Plans: the catalogue is a super admin’s, buying again extends, a payment applies once, old rows are untouched';

const save = (ctx, who, id, data, reason = 'agreed with the owner') =>
  club.one(ctx, who, 'select public.admin_save_plan($1, $2::jsonb, $3) as r', [id, JSON.stringify(data), reason]);
const apply = async (ctx, user, plan, months, payment = null, money = { term_minor: 300000 * months, paid_minor: 300000 * months }) =>
  (await ctx.admin.query('select public.plan_apply($1, $2, $3, $4::jsonb, $5) as r', [user, plan, months, JSON.stringify(money), payment])).rows[0].r;
const subs = async (ctx, user) =>
  (await ctx.admin.query('select * from public.subscriptions where user_id = $1 order by created_at, starts_at', [user])).rows;
const current = async (ctx, user, mode = 'buyer') =>
  (await ctx.admin.query('select (public.ensure_plan_assignment($1, $2)).*', [user, mode])).rows[0];
const months = (a, b) => Math.round((b - a) / (30.4 * 86400000));

export const tests = [
  {
    name: 'only a super admin changes the catalogue, discounts and settings; finance and read-only can look; notices carry no amounts',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const calls = [
        ['select public.admin_save_plan($1, $2::jsonb, $3) as r', ['plan_buyer_starter', '{"name":"X","ladder_rank":1}', 'agreed with the owner']],
        ['select public.admin_save_term_discount(2, 7, $1) as r', ['agreed with the owner']],
        ['select public.admin_save_plan_setting($1, 9, $2) as r', ['renew_window_days', 'agreed with the owner']],
      ];
      for (const role of ['admin_finance', 'admin_operations', 'admin_support', 'admin_readonly']) {
        const who = await club.staff(ctx, role);
        for (const [sql, p] of calls) await assert.rejects(() => club.one(ctx, who, sql, p), /permission_denied/);
      }
      const buyer = await club.buyer(ctx);
      await assert.rejects(() => club.one(ctx, buyer, 'select public.admin_get_plan_catalog() as r', []), /permission_denied/);
      for (const role of ['admin_finance', 'admin_readonly']) {
        const c = await club.one(ctx, await club.staff(ctx, role), 'select public.admin_get_plan_catalog() as r', []);
        assert.deepEqual(c.discounts.map((d) => d.pct), [0, 5, 10, 10, 10, 10]);
        assert.deepEqual(Object.fromEntries(c.settings.map((s) => [s.key, s.value])), {
          grace_days: 0, low_credit_requests: 3, refund_not_upgrades: 1, refund_only_unused: 1, refund_return_fee: 0, refund_window_hours: 48, renew_window_days: 7, rollover: 0,
        });
        assert.equal(c.plans.length, 4);
      }
      await assert.rejects(() => save(ctx, sup, 'plan_buyer_starter', { name: 'Starter', ladder_rank: 1 }, 'short'), /reason_required/);
      await assert.rejects(() => save(ctx, sup, 'plan_buyer_free', { name: 'Free', ladder_rank: 0, active: false }), /out_of_bounds/);
      await assert.rejects(() => save(ctx, sup, 'plan_buyer_starter', { name: 'Starter', ladder_rank: 1, bullets: [1] }), /out_of_bounds/);
      await assert.rejects(() => club.one(ctx, sup, 'select public.admin_save_term_discount(1, 5, $1) as r', ['agreed with the owner']), /out_of_bounds/);
      await assert.rejects(() => club.one(ctx, sup, "select public.admin_save_plan_setting('grace_days', 31, $1) as r", ['agreed with the owner']), /out_of_bounds/);

      const made = await save(ctx, sup, null, { mode: 'buyer', name: 'Plus', ladder_rank: 2, price_minor: 900000, bullets: ['Twelve requests'], limits: { requestsPerMonth: 12 } });
      assert.equal(made.id, 'plan_buyer_plus');
      const c = await club.one(ctx, sup, 'select public.admin_get_plan_catalog() as r', []);
      const plus = c.plans.find((p) => p.id === 'plan_buyer_plus');
      assert.deepEqual([plus.price_minor, plus.limits.requestsPerMonth, plus.bullets], [900000, 12, ['Twelve requests']]);
      await club.one(ctx, sup, 'select public.admin_save_term_discount(2, 7, $1) as r', ['agreed with the owner']);
      await club.one(ctx, sup, 'select public.admin_save_term_discount(2, 5, $1) as r', ['agreed with the owner']);
      const notes = (await ctx.admin.query("select title, body from public.admin_notifications where entity_type = 'price'")).rows;
      for (const n of notes) assert.doesNotMatch(n.title + n.body, /\d{3}|₦/);
      const audit = await ctx.admin.query("select count(*)::int as n from public.audit_log where action = 'price_changed' and actor = $1", [sup.userId]);
      assert.equal(audit.rows[0].n, 3);
    },
  },
  {
    name: 'buying again extends from the end of what is paid; a payment applies once; a lower plan waits its turn',
    async run(ctx) {
      const user = (await club.buyer(ctx)).userId;
      const pay = '00000000-0000-4000-8000-000000000447';
      const a = await apply(ctx, user, 'plan_buyer_starter', 3, pay);
      assert.equal(a.status, 'active');
      assert.equal((await apply(ctx, user, 'plan_buyer_starter', 3, pay)).subscription_id, a.subscription_id);
      const b = await apply(ctx, user, 'plan_buyer_starter', 1);
      assert.equal(b.status, 'scheduled');
      const rows = (await subs(ctx, user)).filter((s) => s.plan_id === 'plan_buyer_starter');
      assert.equal(rows.length, 2);
      assert.equal(+rows[1].starts_at, +rows[0].ends_at);
      assert.equal(months(rows[0].starts_at, rows[1].ends_at), 4);
      assert.equal(rows[0].price_paid_minor, 900000);
      assert.equal((await current(ctx, user)).id, a.subscription_id);

      // The day comes: the renewal takes over.
      await ctx.admin.query("update public.subscriptions set starts_at = starts_at - interval '4 months', ends_at = ends_at - interval '3 months' where id = $1", [a.subscription_id]);
      await ctx.admin.query("update public.subscriptions set starts_at = now() - interval '1 minute' where id = $1", [b.subscription_id]);
      assert.equal((await current(ctx, user)).id, b.subscription_id);

      // Bought after it ended: starts now.
      await ctx.admin.query("update public.subscriptions set starts_at = now() - interval '2 months', ends_at = now() - interval '1 day' where id = $1", [b.subscription_id]);
      const c = await apply(ctx, user, 'plan_buyer_starter', 1);
      const now = (await subs(ctx, user)).find((s) => s.id === c.subscription_id);
      assert.ok(Math.abs(now.starts_at - Date.now()) < 120000);
      assert.equal(c.status, 'active');
    },
  },
  {
    name: 'the allowance counts from the start of the month, so a longer term gets it every month; grace days hold the plan',
    async run(ctx) {
      const user = (await club.buyer(ctx)).userId;
      const a = await apply(ctx, user, 'plan_buyer_starter', 3);
      await ctx.admin.query("insert into public.usage_events (user_id, mode, type, units, est_cost_minor, created_at) values ($1, 'buyer', 'request', 1, 0, now() - interval '40 days'), ($1, 'buyer', 'request', 1, 0, now())", [user]);
      assert.equal((await ctx.admin.query("select public.usage_count_for_meter($1, 'buyer', 'request') as n", [user])).rows[0].n, 1);
      await ctx.admin.query("update public.subscriptions set starts_at = now() - interval '3 months', ends_at = now() - interval '1 hour' where id = $1", [a.subscription_id]);
      await ctx.admin.query("update public.plan_settings set value = 2 where key = 'grace_days'");
      assert.equal((await current(ctx, user)).id, a.subscription_id);
      await ctx.admin.query("update public.plan_settings set value = 0 where key = 'grace_days'");
      assert.equal((await current(ctx, user)).plan_id, 'plan_buyer_free');
      assert.equal((await ctx.admin.query('select status from public.subscriptions where id = $1', [a.subscription_id])).rows[0].status, 'expired');
    },
  },
  {
    name: 'rolled back and applied again: existing subscriptions, dates and balances are unchanged',
    async run(ctx) {
      await ctx.admin.query(club.migration('20261211000370_subscription_engine', true));
      await ctx.admin.query(club.migration('20261211000369_plan_catalog', true));
      const user = (await club.buyer(ctx)).userId;
      await ctx.admin.query(
        `insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
         values ($1, 'plan_buyer_starter', 1, 'buyer', now() - interval '3 days', now() + interval '27 days', 'active')`, [user]);
      const before = (await subs(ctx, user))[0];
      const wallets = async () => (await ctx.admin.query('select coalesce(sum(balance_minor), 0)::bigint as n, count(*)::int as c from public.credit_wallets')).rows[0];
      const held = await wallets();
      await ctx.admin.query(club.migration('20261211000369_plan_catalog'));
      await ctx.admin.query(club.migration('20261211000370_subscription_engine'));
      const after = (await subs(ctx, user))[0];
      for (const key of ['id', 'plan_id', 'version', 'status']) assert.equal(after[key], before[key]);
      assert.deepEqual([+after.starts_at, +after.ends_at], [+before.starts_at, +before.ends_at]);
      assert.deepEqual(await wallets(), held);
      assert.equal((await current(ctx, user)).id, before.id);
    },
  },
  cleanup,
];
