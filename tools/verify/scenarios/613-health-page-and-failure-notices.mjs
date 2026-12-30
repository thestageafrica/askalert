/** Scenario 613: the Health page stays quick and whole, failures become one plain notice, and the bell counts agree (migration 527). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';

export const title = 'Health page: long run history, one broken area, every staff role, grouped failure notices, the failed list, and the bell';
export const ownDatabase = true;

const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000527_health_page_and_failure_notices${end}`, import.meta.url), 'utf8');
const health = (ctx, who) => rpc(ctx, who, 'select public.admin_health_overview() as r');
const bell = (ctx, who) => rpc(ctx, who, 'select public.admin_list_notifications(20, 0, false, null, null) as r');
const failRow = (ctx, code, n = 1) => ctx.admin.query(`with i as (select id from public.whatsapp_identities where phone_hash = 'h613')
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) select i.id, 'k613-' || gen_random_uuid(), '{"kind":"text","body":"private words"}'::jsonb, 'queued' from i, generate_series(1, ${n}) returning id`)
  .then(async ({ rows }) => { for (const r of rows) await ctx.admin.query("update public.whatsapp_outbox set status = 'failed', error_code = $2 where id = $1", [r.id, code]); });
const notices = async (ctx) => (await ctx.admin.query("select * from public.admin_notifications where entity_id = 'whatsapp_outbox' order by created_at desc")).rows;

export const setup = async (ctx) => {
  const staff = {};
  for (const role of ['super', 'operations', 'support', 'readonly', 'finance']) staff[role] = await createAdmin(ctx.admin, `admin_${role}`);
  await ctx.admin.query("insert into public.whatsapp_identities (phone_e164, phone_hash) values ('+2348000006130', 'h613')");
  return { staff };
};
const world = (ctx) => ctx.state ?? ctx.setup ?? ctx;

export const tests = [
  {
    name: 'with a long run history the page and the 5 minute check read only the new runs, for each staff role',
    async run(ctx) {
      const { staff } = world(ctx);
      await ctx.admin.query('create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, command text, start_time timestamptz, end_time timestamptz)');
      await ctx.admin.query(`insert into cron.job_run_details (jobid, status, command, start_time, end_time)
        select j.jobid, 'succeeded', repeat('x', 1500), now() - make_interval(mins => 1200 - g), now() - make_interval(mins => 1200 - g) from generate_series(1, 1200) g, cron.job j`);
      const size = (await row(ctx, "select count(*)::int n, pg_size_pretty(pg_total_relation_size('cron.job_run_details')) s from cron.job_run_details"));
      let t = Date.now();
      await ctx.admin.query(`select (select max(d.end_time) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'succeeded'),
        (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1) from cron.job j`);
      const old = Date.now() - t;
      await ctx.admin.query('select public.schedule_runs_note()');
      const cursor = async () => Number((await row(ctx, 'select next_runid n from public.schedule_cursor')).n);
      assert.equal(await cursor(), size.n + 1);
      t = Date.now();
      await ctx.admin.query('select public.health_tick()');
      const tick = Date.now() - t;
      for (const role of ['super', 'operations', 'support', 'readonly']) {
        t = Date.now();
        const h = await health(ctx, staff[role]);
        assert.ok(h.rows.length >= 11 && h.rows.every((r) => !r.unread), role);
        assert.equal(h.rows.find((r) => r.area === 'schedules').state, 'green');
        if (role === 'super') console.log(`        ${size.n} runs, ${size.s}: the old question alone ${old} ms; now the whole check ${tick} ms, the page ${Date.now() - t} ms in one call`);
        assert.ok(Date.now() - t < 1500);
      }
      await assert.rejects(() => health(ctx, staff.finance), /permission_denied/);
      // A run that is still going is looked at again. A failed one shows.
      await ctx.admin.query("insert into cron.job_run_details (jobid, status, start_time) select jobid, 'running', now() from cron.job where jobname = 'askalert-release-payouts'");
      await ctx.admin.query('select public.schedule_runs_note()');
      assert.equal(await cursor(), size.n + 1);
      await ctx.admin.query("update cron.job_run_details set status = 'failed', end_time = now() where status = 'running'");
      await ctx.admin.query('select public.schedule_runs_note()');
      const s = (await health(ctx, staff.support)).rows.find((r) => r.area === 'schedules');
      assert.deepEqual([s.state, s.problems], ['red', 1]);
      assert.equal(await cursor(), size.n + 2);
    },
  },
  {
    name: 'one broken area says so with a code, and every other area still shows, also in the 5 minute check',
    async run(ctx) {
      const { staff } = world(ctx);
      await ctx.admin.query('alter table public.push_event_deliveries rename to push_event_deliveries_gone');
      try {
        const h = await health(ctx, staff.support);
        const push = h.rows.find((r) => r.area === 'push');
        assert.deepEqual([push.unread, push.code, push.state, push.summary], [true, '42P01', 'amber', 'Could not read this part.']);
        assert.equal(h.rows.filter((r) => r.unread).length, 1);
        assert.ok(h.rows.length >= 11 && h.settings);
        await ctx.admin.query('select public.health_tick()');
        const n = await row(ctx, "select title, body from public.admin_notifications where entity_id = 'health_push'");
        assert.equal(n.title, 'The health check had a problem');
        assert.match(n.body, /The database refused a step\. Code: health_push\/42P01\.$/);
      } finally {
        await ctx.admin.query('alter table public.push_event_deliveries_gone rename to push_event_deliveries');
      }
      assert.ok((await health(ctx, staff.support)).rows.every((r) => !r.unread));
    },
  },
  {
    name: 'repeated failures are one notice with a count, the times, a reason and a link to the exact list; someone who read it is told again after an hour',
    async run(ctx) {
      const { staff } = world(ctx);
      await failRow(ctx, 'not_allowlisted');
      await failRow(ctx, 'unknown_provider_error_131000', 3);
      let [n, ...more] = await notices(ctx);
      assert.equal(more.length, 0);
      assert.equal(n.title, 'WhatsApp messages were not sent');
      assert.match(n.body, /^4 times\. First \d+ \w+ \d\d:\d\d, last .*Likely reason: WhatsApp refused it with a code we do not know \(131000\)\. Code: whatsapp_outbox\/send_failed\.$/);
      assert.doesNotMatch(n.body, /private|234800/);
      assert.equal(n.deep_link, '/health/?tab=whatsapp&reason=send_failed');
      await rpc(ctx, staff.support, 'select public.admin_mark_notification_read($1) as r', [n.id]);
      await failRow(ctx, 'auth_error');
      const reads = async () => Number((await row(ctx, 'select count(*) n from public.admin_notification_reads where notification_id = $1 and read_at is not null', [n.id])).n);
      assert.equal(await reads(), 1, 'not again within the hour');
      await ctx.admin.query("update public.admin_notifications set created_at = created_at - interval '2 hours' where id = $1", [n.id]);
      await failRow(ctx, 'auth_error');
      assert.equal(await reads(), 0);
      [n, ...more] = await notices(ctx);
      assert.deepEqual([more.length, n.repeats], [0, 6]);
      await ctx.admin.query("update public.admin_notifications set created_at = created_at - interval '8 days', dedupe_key = 'job-alert:whatsapp_outbox:send_failed:2026010100' where id = $1", [n.id]);
      await failRow(ctx, 'auth_error');
      assert.equal((await notices(ctx)).length, 1 + 1, 'after a quiet week it is a new notice');
    },
  },
  {
    name: 'the list behind the notice has the same rows as the count, with the stored reason, and no text or number',
    async run(ctx) {
      const { staff } = world(ctx);
      const counts = await rpc(ctx, staff.readonly, 'select public.admin_whatsapp_undelivered(7) as r');
      for (const c of counts.reasons) {
        const rows = await rpc(ctx, staff.readonly, 'select public.admin_whatsapp_undelivered_rows($1, 7) as r', [c.reason]);
        assert.equal(rows.length, c.count, c.reason);
        assert.deepEqual(Object.keys(rows[0]).sort(), ['at', 'code', 'id', 'template', 'thread_id', 'tries', 'why']);
        assert.doesNotMatch(JSON.stringify(rows), /private words|0006130/);
      }
      const refused = await rpc(ctx, staff.support, "select public.admin_whatsapp_undelivered_rows('send_failed', 7) as r");
      assert.ok(refused.some((r) => r.code === 'auth_error' && r.why === 'WhatsApp refused our access key'));
      await assert.rejects(() => rpc(ctx, staff.finance, "select public.admin_whatsapp_undelivered_rows('send_failed', 7) as r"), /permission_denied/);
    },
  },
  {
    name: 'the bell and the panel count the same groups, each person sees their own, and Mark all as read clears both',
    async run(ctx) {
      const { staff } = world(ctx);
      await ctx.admin.query(`insert into public.admin_notifications (type, severity, title, body, audience, audience_role, dedupe_key)
        select 'system', 'info', 'Waiting ' || g, 'b', case when g > 400 then 'role' else 'all' end, case when g > 400 then 'admin_finance' end, 'n613-' || g from generate_series(1, 430) g`);
      const t = Date.now();
      const b = await bell(ctx, staff.support);
      const ms = Date.now() - t;
      assert.equal(b.groups.reduce((n, g) => n + g.count, 0), b.unread);
      assert.ok(b.unread >= 400 && b.groups.length < 12 && b.items.length === 20);
      assert.equal(b.groups.find((g) => g.title.startsWith('Waiting')).count, 400);
      const f = await bell(ctx, staff.finance);
      assert.deepEqual([f.unread, f.groups.length], [30, 1]);
      await rpc(ctx, staff.support, 'select public.admin_mark_all_notifications_read() as r');
      const after = await bell(ctx, staff.support);
      assert.deepEqual([after.unread, after.groups], [0, []]);
      assert.equal((await bell(ctx, staff.finance)).unread, 30, 'only for the person who tapped it');
      console.log(`        the bell with ${b.unread} unread: ${ms} ms`);
    },
  },
  {
    name: 'the rollback and the migration both run again',
    async run(ctx) {
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal((await row(ctx, "select to_regclass('public.schedule_runs') t")).t, null);
      assert.ok((await health(ctx, world(ctx).staff.support)).rows.length >= 11);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.ok((await health(ctx, world(ctx).staff.support)).rows.every((r) => !r.unread));
      await ctx.admin.query('drop table cron.job_run_details');
    },
  },
];
