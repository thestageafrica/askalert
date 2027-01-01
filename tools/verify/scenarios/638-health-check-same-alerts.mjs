/** Scenario 638: the faster health check gives the same answer as the old one, and the same alerts go out (migration 553). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';
import { row } from '../p44-fixtures.mjs';

export const title = 'Health check: each area goes red for the same reasons as before, with the same summary and the same one alert';
export const ownDatabase = true;
const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000553_background_load${end}`, import.meta.url), 'utf8');
const read = async (ctx) => (await row(ctx, 'select public.health_rows() r')).r;
/** The rows from the old check and from the new one, on the same data at the same moment. */
const both = async (ctx) => {
  await ctx.admin.query('begin');
  try {
    const now = await read(ctx);
    await ctx.admin.query(file('rollbacks', '.down.sql').replace(/notify pgrst.*/, ''));
    return { now, before: await read(ctx) };
  } finally { await ctx.admin.query('rollback'); }
};
const area = (rows, name) => rows.find((r) => r.area === name);
const AREAS = ['jobs', 'schedules', 'push', 'email', 'whatsapp', 'whatsapp_templates', 'webhooks', 'payments', 'payouts', 'moderator', 'auth_email'];
const quiet = async (ctx, sql, args) => { await ctx.admin.query('set session_replication_role = replica'); try { return await ctx.admin.query(sql, args); } finally { await ctx.admin.query('set session_replication_role = origin'); } };

export const setup = async (ctx) => {
  const buyer = await newBuyer(ctx.admin);
  const purpose = (await row(ctx, "select (regexp_matches(pg_get_constraintdef(oid), '''(\\w+)'''))[1] p from pg_constraint where conrelid = 'public.payments'::regclass and pg_get_constraintdef(oid) like '%purpose%' limit 1")).p;
  const pay = async (ref, status = 'pending', more = '') => (await quiet(ctx, `insert into public.payments (buyer_user_id, purpose, amount_minor, status, provider, tx_ref, created_at) values ($1, $2, 100000, $3, 'flutterwave', $4, now() - interval '3 hours') returning id`, [buyer, purpose, status, ref])).rows[0].id;
  const told = (ref, { event = 'charge.completed', status = 'successful', ago = '1 hour', source = 'flutterwave' } = {}) =>
    quiet(ctx, 'insert into public.webhook_events (id, source, received_at, payload) values (gen_random_uuid()::text, $1, now() - $2::interval, $3)', [source, ago, { event, data: { status, ...(ref === null ? {} : { tx_ref: ref }) } }]);
  return { pay, told };
};

export const tests = [
  {
    name: 'a payment taken at the provider and not here: the same ones count, one by one',
    async run(ctx) {
      const count = async () => { const r = await both(ctx); assert.deepEqual(r.now, r.before); return area(r.now, 'payments').summary; };
      const start = await count();
      assert.match(start, /^0 paid at the provider/);
      // These must never count.
      await ctx.pay('no-message'); await ctx.pay(null);
      await ctx.pay('refused'); await ctx.told('refused', { status: 'failed' });
      await ctx.pay('other-event'); await ctx.told('other-event', { event: 'transfer.completed' });
      await ctx.pay('too-old'); await ctx.told('too-old', { ago: '15 days' });
      await ctx.pay('too-new'); await ctx.told('too-new', { ago: '5 minutes' });
      await ctx.pay('elsewhere'); await ctx.told('elsewhere', { source: 'whatsapp' });
      await ctx.pay('done', 'paid'); await ctx.told('done');
      await ctx.pay('back', 'refunded'); await ctx.told('back');
      await ctx.told('nobody'); await ctx.told(null);
      assert.match(await count(), /^0 paid at the provider/);
      // And these must, each once.
      await ctx.pay('by-ref'); await ctx.told('by-ref'); await ctx.told('by-ref', { status: 'SUCCESSFUL' });
      assert.match(await count(), /^1 paid at the provider/);
      const tried = await ctx.pay('first-try', 'expired');
      await quiet(ctx, "insert into public.payment_attempts (payment_id, tx_ref) values ($1, 'second-try')", [tried]); await ctx.told('second-try');
      assert.match(await count(), /^2 paid at the provider/);
      const noted = await ctx.pay('noted', 'cancelled');
      await quiet(ctx, "insert into public.ops_payment_mismatches (payment_id, reason) values ($1, 'amount')", [noted]);
      assert.match(await count(), /^3 paid at the provider/);
    },
  },
  {
    name: 'every area is checked, and a problem in each one shows the same state, number and words',
    async run(ctx) {
      const { admin } = ctx;
      assert.deepEqual((await read(ctx)).map((r) => r.area).sort(), [...AREAS].sort());
      await quiet(ctx, "insert into public.job_dead_letters (payload, error_code) select '{\"type\":\"x\"}'::jsonb, 'x' from generate_series(1, 3)");
      await admin.query("insert into public.ops_heartbeats (name, last_ok_at) values ('process-jobs', now() - interval '2 hours') on conflict (name) do update set last_ok_at = excluded.last_ok_at");
      await admin.query("insert into public.schedule_runs (jobname, last_ok_at, last_status) values ('askalert-release-payouts', now() - interval '1 day', 'failed') on conflict (jobname) do update set last_ok_at = excluded.last_ok_at, last_status = 'failed'");
      await quiet(ctx, "insert into public.push_event_deliveries (user_id, mode, event_key, status) select gen_random_uuid(), 'buyer', 'x', 'failed' from generate_series(1, 8)");
      await quiet(ctx, "insert into public.vendor_status_emails (notification_id, user_id, kind, status, finished_at) select gen_random_uuid(), gen_random_uuid(), 'x', 'failed', now() from generate_series(1, 8)");
      await quiet(ctx, "insert into public.whatsapp_outbox (identity_id, idempotency_key, status, error_code) select gen_random_uuid(), 'k638' || g, 'failed', 'send_failed' from generate_series(1, 8) g");
      await admin.query("insert into public.ops_auth_email_hours (hour, sent, failed) values (date_trunc('hour', now()), 0, 9) on conflict (hour) do update set failed = 9");
      const r = await both(ctx);
      assert.deepEqual(r.now, r.before);
      for (const name of ['jobs', 'schedules', 'push', 'email', 'whatsapp', 'payments', 'auth_email']) assert.equal(area(r.now, name).state, 'red', name);
    },
  },
  {
    name: 'an area that stays red tells staff once, after the same wait',
    async run(ctx) {
      await createAdmin(ctx.admin, 'admin_super');
      const alerts = async () => (await ctx.admin.query("select entity_id from public.admin_notifications where entity_type = 'health' order by entity_id")).rows.map((r) => r.entity_id);
      const tick = async () => (await row(ctx, 'select public.health_tick() r')).r.alerts;
      const wait = (await row(ctx, "select red_alert_minutes m from public.health_settings where id = 'default'")).m;
      assert.equal(await tick(), 0, 'red for a moment is not an alert');
      await ctx.admin.query('update public.health_states set red_since = now() - make_interval(mins => $1) where red_since is not null', [wait - 1]);
      assert.equal(await tick(), 0);
      const red = (await ctx.admin.query("select area from public.health_states where state = 'red' order by area")).rows.map((r) => r.area);
      await ctx.admin.query('update public.health_states set red_since = now() - make_interval(mins => $1) where red_since is not null', [wait + 1]);
      assert.equal(await tick(), red.length);
      assert.deepEqual(await alerts(), red);
      assert.equal(await tick(), 0);
      assert.deepEqual(await alerts(), red);
    },
  },
];
