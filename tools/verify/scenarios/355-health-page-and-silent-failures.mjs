import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { call } from '../p13x-fixtures.mjs';
import { cleanup, dbRow, job, one, release } from '../p35-fixtures.mjs';
import { sweepStuckPayments } from '../../../supabase/functions/_shared/flw-sweep.ts';

/** Health reads the share of failed sends in the whole database, so rows from other scenarios would change its colours. */
export const ownDatabase = true;
export const title = 'Health page: every area turns red on its own failure; quiet failures raise an admin alert';

const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const service = { role: 'service_role' };
const admin = async (ctx, role) => ({ userId: (await createAdmin(ctx.admin, role)).userId });
const asService = (ctx, sql, params) => ctx.as(service, (c) => c.query(sql, params));
const overview = (ctx, who) => one(ctx, who, 'select public.admin_health_overview() as r', []);
const area = async (ctx, who, id) => (await overview(ctx, who)).rows.find((r) => r.area === id);
const alerts = async (ctx, like) => (await ctx.admin.query('select * from public.admin_notifications where dedupe_key like $1', [like])).rows;
const tick = (ctx) => asService(ctx, 'select public.health_tick() as r');
const setSettings = (ctx, who, values, reason) =>
  one(ctx, who, 'select public.admin_set_health_settings($1::jsonb, $2) as r', [JSON.stringify(values), reason]);

const webhook = (ctx, txRef) =>
  ctx.admin.query(
    `insert into public.webhook_events (id, source, payload, received_at)
     values ('flutterwave:charge.completed:' || gen_random_uuid(), 'flutterwave', $1::jsonb, now() - interval '1 hour')`,
    [JSON.stringify({ event: 'charge.completed', data: { status: 'successful', tx_ref: txRef } })],
  );

const AREAS = ['jobs', 'schedules', 'push', 'email', 'whatsapp', 'whatsapp_templates', 'webhooks', 'payments', 'payouts', 'moderator', 'auth_email'];

export const tests = [
  {
    name: 'only admins can call or read the health functions; anon and vendors are refused',
    async run(ctx) {
      const x = await job(ctx);
      for (const sql of [
        'select public.admin_health_overview()',
        "select public.admin_set_health_settings('{}'::jsonb, 'no right')",
        'select public.health_tick()',
        'select public.health_rows()',
        "select public.ops_alert('a', 'b')",
        "select public.service_heartbeat('process-jobs')",
        'select public.service_record_auth_email(true)',
        "select public.service_record_payment_mismatch('x', 'y')",
      ]) {
        await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query(sql)), /permission/i, sql);
        await assert.rejects(() => call(ctx.as, x.vendor, sql), /permission|super_admin_required/i, sql);
      }
      for (const table of ['ops_heartbeats', 'ops_auth_email_hours', 'ops_payment_mismatches', 'health_settings', 'health_states']) {
        await assert.rejects(() => ctx.as({ role: 'anon' }, (c) => c.query(`select * from public.${table}`)), /permission/i, table);
        assert.equal((await call(ctx.as, x.vendor, `select count(*)::int as n from public.${table}`)).rows[0].n, 0, table);
      }
      const seen = await overview(ctx, await admin(ctx, 'admin_readonly'));
      assert.deepEqual(seen.rows.map((r) => r.area), AREAS);
      assert.equal(seen.can_edit, false);
      assert.doesNotMatch(JSON.stringify(seen), /[0-9a-f]{8}-[0-9a-f]{4}-/);
    },
  },
  {
    name: 'limits: super admin only, a reason is required, bounds hold, the change is audited',
    async run(ctx) {
      const sup = await admin(ctx, 'admin_super');
      const ops = await admin(ctx, 'admin_operations');
      await assert.rejects(() => setSettings(ctx, ops, { red_alert_minutes: 45 }, 'slower alerts'), /super_admin_required/);
      await assert.rejects(() => setSettings(ctx, sup, { red_alert_minutes: 45 }, ' '), /reason_required/);
      await assert.rejects(() => setSettings(ctx, sup, { red_alert_minutes: 1 }, 'slower alerts'), /check constraint/);
      await setSettings(ctx, sup, { red_alert_minutes: 45 }, 'slower alerts');
      assert.equal((await overview(ctx, sup)).settings.red_alert_minutes, 45);
      const log = await dbRow(ctx, "select actor, payload from public.audit_log where action = 'health_thresholds_changed' order by created_at desc limit 1");
      assert.equal(log.actor, sup.userId);
      assert.deepEqual([log.payload.before.red_alert_minutes, log.payload.after.red_alert_minutes, log.payload.reason], [30, 45, 'slower alerts']);
      await setSettings(ctx, sup, { red_alert_minutes: 30 }, 'back to normal');
    },
  },
  {
    name: 'a stuck job and a stopped worker turn Background jobs red; counts only',
    async run(ctx) {
      const sup = await admin(ctx, 'admin_super');
      await ctx.admin.query("delete from pgmq.q where queue_name = 'askalert_jobs'");
      await ctx.admin.query('delete from public.job_dead_letters');
      await asService(ctx, "select public.service_heartbeat('process-jobs')");
      assert.equal((await area(ctx, sup, 'jobs')).state, 'green');
      await ctx.admin.query(
        `insert into pgmq.q (queue_name, message, enqueued_at)
         values ('askalert_jobs', '{"type":"payment_reminder","requestId":"secret-ref"}', now() - interval '2 hours')`);
      const row = await area(ctx, sup, 'jobs');
      assert.equal(row.state, 'red');
      assert.deepEqual(row.details, [{ name: 'payment_reminder', stuck: 1, waiting: 1 }]);
      assert.doesNotMatch(JSON.stringify(row), /secret-ref/);
      await ctx.admin.query("delete from pgmq.q where queue_name = 'askalert_jobs'");
      await ctx.admin.query("update public.ops_heartbeats set last_ok_at = now() - interval '2 hours'");
      assert.equal((await area(ctx, sup, 'jobs')).state, 'red');
      await asService(ctx, "select public.service_heartbeat('process-jobs')");
    },
  },
  {
    name: 'a failing or late scheduled job turns Scheduled jobs red',
    async run(ctx) {
      const sup = await admin(ctx, 'admin_super');
      await ctx.admin.query(`create table if not exists cron.job_run_details
        (runid bigserial primary key, jobid bigint, status text, start_time timestamptz, end_time timestamptz)`);
      await ctx.admin.query(`insert into cron.job_run_details (jobid, status, start_time, end_time) select jobid, 'succeeded', now(), now() from cron.job`);
      await ctx.admin.query('select public.schedule_runs_note()');
      assert.equal((await area(ctx, sup, 'schedules')).state, 'green');
      await ctx.admin.query(`insert into cron.job_run_details (jobid, status, start_time, end_time)
        select jobid, 'failed', now() + interval '1 second', now() from cron.job where jobname = 'askalert-release-payouts'`);
      await ctx.admin.query('select public.schedule_runs_note()');
      const row = await area(ctx, sup, 'schedules');
      assert.deepEqual([row.state, row.problems], ['red', 1]);
      assert.equal(row.details.find((d) => d.name === 'askalert-release-payouts').bad, true);
      await ctx.admin.query('drop table cron.job_run_details');
    },
  },
  {
    name: 'a taken payment with no provider message turns that row red',
    async run(ctx) {
      const sup = await admin(ctx, 'admin_super');
      await ctx.admin.query('delete from public.webhook_events');
      const x = await job(ctx, { finish: false });
      await ctx.admin.query("update public.payments set paid_at = now() - interval '1 hour', provider = 'flutterwave' where id = $1", [x.paymentId]);
      assert.equal((await area(ctx, sup, 'webhooks')).state, 'red');
      await ctx.admin.query(
        `insert into public.webhook_events (id, source, payload) values ('flutterwave:x:' || gen_random_uuid(), 'flutterwave', '{}'::jsonb)`);
      assert.equal((await area(ctx, sup, 'webhooks')).state, 'green');
    },
  },
  {
    name: 'paid at the provider but not here turns Payments red, and so does a refused charge from the sweeper',
    async run(ctx) {
      const sup = await admin(ctx, 'admin_super');
      await ctx.admin.query('delete from public.webhook_events');
      await ctx.admin.query('delete from public.ops_payment_mismatches');
      const x = await job(ctx, { finish: false });
      await ctx.admin.query("update public.payments set status = 'pending', tx_ref = 'h355-a' where id = $1", [x.paymentId]);
      assert.notEqual((await area(ctx, sup, 'payments')).state, 'red');
      await webhook(ctx, 'h355-a');
      assert.equal((await area(ctx, sup, 'payments')).state, 'red');
      await ctx.admin.query('delete from public.webhook_events');

      const result = await sweepStuckPayments({
        rpc: async (name, args) => {
          if (name === 'service_payments_to_verify') return { data: [{ payment_id: x.paymentId, tx_refs: ['h355-a'], status: 'pending' }], error: null };
          if (name === 'service_apply_flutterwave_charge') return { data: { ok: false, reason: 'amount_mismatch' }, error: null };
          const keys = Object.keys(args);
          await asService(ctx, `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`, keys.map((k) => args[k]));
          return { data: null, error: null };
        },
        verifyByReference: async () => ({
          ok: true, status: 200,
          data: { id: 355, status: 'successful', currency: 'NGN', tx_ref: 'h355-a', amount: 1 },
        }),
        log: () => undefined,
      });
      assert.equal(result.refused, 1);
      assert.equal((await dbRow(ctx, 'select reason from public.ops_payment_mismatches where payment_id = $1', [x.paymentId])).reason, 'amount_mismatch');
      assert.equal((await area(ctx, sup, 'payments')).state, 'red');
      assert.ok((await alerts(ctx, 'job-alert:payments:amount_mismatch:%')).length === 1);
      await ctx.admin.query("update public.payments set status = 'paid' where id = $1", [x.paymentId]);
      assert.notEqual((await area(ctx, sup, 'payments')).state, 'red');
    },
  },
  {
    name: 'a payout released and not paid for days turns Payouts red',
    async run(ctx) {
      const sup = await admin(ctx, 'admin_super');
      await ctx.admin.query("update public.payouts set status = 'cancelled' where status in ('pending', 'processing', 'failed')");
      const x = await job(ctx);
      await release(ctx, x);
      assert.equal((await area(ctx, sup, 'payouts')).state, 'green');
      await ctx.admin.query("update public.payouts set released_at = now() - interval '5 days' where id = $1", [x.payoutId]);
      const row = await area(ctx, sup, 'payouts');
      assert.equal(row.state, 'red');
      assert.match(row.summary, /^1 released and not paid for over 3 days/);
    },
  },
  {
    name: 'push, email, WhatsApp, moderator and sign-in email failures turn their rows red',
    async run(ctx) {
      const sup = await admin(ctx, 'admin_super');
      for (let i = 0; i < 6; i += 1) await asService(ctx, 'select public.service_record_auth_email(false)');
      assert.equal((await area(ctx, sup, 'auth_email')).state, 'red');

      await ctx.admin.query(
        `insert into public.push_event_deliveries (user_id, mode, event_key, status)
         select null, 'vendor', 'payout_paid', 'failed' from generate_series(1, 6)`);
      assert.equal((await area(ctx, sup, 'push')).state, 'red');

      const { userId } = await admin(ctx, 'admin_support');
      const n = await dbRow(ctx,
        `insert into public.notifications (user_id, mode, event_type, title, body) values ($1, 'vendor', 'payout_paid', 't', 'b') returning id`, [userId]);
      await ctx.admin.query('delete from public.vendor_status_emails where notification_id = $1', [n.id]);
      await ctx.admin.query(
        `insert into public.vendor_status_emails (notification_id, user_id, kind, status, created_at)
         values ($1, $2, 'payout', 'pending', now() - interval '2 hours')`, [n.id, userId]);
      assert.equal((await area(ctx, sup, 'email')).state, 'red');

      const identity = await dbRow(ctx,
        "insert into public.whatsapp_identities (phone_e164, phone_hash) values ('+2348000003550', 'h355') returning id", []);
      await ctx.admin.query(
        `insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status, created_at)
         values ($1, 'h355-stuck', '{}'::jsonb, 'queued', now() - interval '2 hours')`, [identity.id]);
      assert.equal((await area(ctx, sup, 'whatsapp')).state, 'red');
      await ctx.admin.query("update public.whatsapp_outbox set status = 'failed' where idempotency_key = 'h355-stuck'");
      assert.equal((await alerts(ctx, 'job-alert:whatsapp_outbox:send_failed:%')).length, 1);

      // The verdicts stand for messages this test does not need to write.
      await ctx.admin.query('set session_replication_role = replica');
      await ctx.admin.query(
        `insert into public.moderation_verdicts (message_id, category, mode, reason_code)
         select gen_random_uuid(), 'error', 'enforce', 'checker_down' from generate_series(1, 6)`);
      await ctx.admin.query('set session_replication_role = origin');
      const mod = await area(ctx, sup, 'moderator');
      assert.equal(mod.state, 'red');
      assert.match(mod.summary, /^Mode (Off|Test|On); \d+ errors/);
    },
  },
  {
    name: 'a red state that lasts alerts admins once, in app and by email, not by WhatsApp',
    async run(ctx) {
      const sup = await admin(ctx, 'admin_super');
      const whatsapp = async () => (await dbRow(ctx, 'select count(*)::int as n from public.whatsapp_outbox')).n;
      await ctx.admin.query('delete from public.health_states');
      await ctx.admin.query("delete from public.admin_notifications where dedupe_key like 'health:%'");
      const before = await whatsapp();
      await tick(ctx);
      assert.equal((await alerts(ctx, 'health:auth_email:%')).length, 0, 'not before the time is up');
      await ctx.admin.query("update public.health_states set red_since = now() - interval '31 minutes' where state = 'red'");
      await tick(ctx);
      await tick(ctx);
      const sent = await alerts(ctx, 'health:auth_email:%');
      assert.equal(sent.length, 1);
      assert.equal(sent[0].severity, 'critical');
      assert.ok((await area(ctx, sup, 'auth_email')).red_since);
      const waiting = (await asService(ctx, 'select public.desk_pending_escalation_emails() as r')).rows[0].r;
      assert.ok(waiting.length > 0 && waiting.every((e) => e.subject && e.toEmail));
      assert.equal(await whatsapp(), before);
      await ctx.admin.query("update public.desk_escalation_emails set status = 'skipped' where status = 'queued'");
      assert.equal((await alerts(ctx, 'job-alert:desk_escalation_emails:not_sent:%')).length, 1);
    },
  },
  {
    name: 'rows nobody will retry are marked failed and said out loud',
    async run(ctx) {
      const x = await job(ctx);
      const event = await dbRow(ctx, 'select id from public.booking_events where booking_id = $1 limit 1', [x.bookingId]);
      await ctx.admin.query(
        `insert into public.booking_wa_queue (event_id, booking_id, event_key, status, attempts)
         values ($1, $2, 'h355', 'queued', 5) on conflict (event_id) do update set status = 'queued', attempts = 5`, [event.id, x.bookingId]);
      await tick(ctx);
      assert.equal((await dbRow(ctx, 'select status from public.booking_wa_queue where event_id = $1', [event.id])).status, 'failed');
      assert.equal((await alerts(ctx, 'job-alert:booking_wa_queue:send_failed:%')).length, 1);
    },
  },
  {
    name: 'database functions raise an alert instead of swallowing, and the fallback worker keeps payment webhooks',
    async run(ctx) {
      const quiet = (await ctx.admin.query(
        `select proname from pg_proc where pronamespace = 'public'::regnamespace
           and prosrc ~* 'exception\\s+when others then\\s+(null;|return null;)' order by 1`)).rows.map((r) => r.proname);
      assert.deepEqual(quiet.filter((n) => !['ops_alert', 'booking_next_action_key', 'inspection_booking_take_offer_time',
        'create_booking_payment', 'create_payment_invoice', 'create_payment_invoice_pre371'].includes(n)), []);
      for (const name of ['refund_booking_payment', 'service_apply_flutterwave_charge_pre424', 'push_event_enqueue', 'desk_notify_inbound_message']) {
        const src = (await dbRow(ctx, "select prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname = $1 limit 1", [name])).prosrc;
        assert.match(src, /ops_alert/, name);
      }
      await ctx.admin.query("delete from pgmq.q where queue_name = 'askalert_jobs'");
      const worker = source('supabase/migrations/20261211000293_health_and_silent_failures.sql');
      assert.match(worker, /job_source in \('whatsapp', 'flutterwave'\)/);
    },
  },
  {
    name: 'Edge Functions: nothing is acknowledged, dropped or lost quietly',
    async run() {
      const jobs = source('supabase/functions/process-jobs/index.ts');
      assert.equal((jobs.match(/rpc\('enqueue_job'/g) ?? []).length, 1, 'every retry goes through requeueJob');
      assert.match(jobs, /if \(error\) \{\r?\n\s+await raiseJobAlert\(client, 'askalert_jobs', 'requeue_failed'\);\r?\n\s+return;/);
      assert.equal((jobs.match(/rpc\('dead_letter_askalert_job'/g) ?? []).length, 1);
      for (const queue of ['whatsapp_outbox', 'booking_wa', 'vendor_alerts', 'bank_decisions', 'payout_transfers', 'desk_maintenance']) {
        assert.ok(jobs.includes(`raiseJobAlert(client, '${queue}'`), queue);
      }
      assert.match(jobs, /service_record_payment_mismatch/);
      assert.match(jobs, /service_heartbeat/);
      const ingest = source('supabase/functions/_shared/webhook-ingest.ts');
      assert.match(ingest, /await forget\('enqueue_failed'\)/);
      assert.match(source('supabase/functions/process-jobs/outbox-store.ts'), /message_not_saved/);
      assert.match(source('supabase/functions/send-auth-email/index.ts'), /recordOutcome\(false\)/);
      assert.match(source('supabase/functions/moderate-message/index.ts'), /ops_raise_job_alert/);
    },
  },
  {
    name: 'the rollback runs and the migration applies again',
    async run({ admin: db }) {
      const has = async () => (await db.query("select to_regprocedure('public.admin_health_overview()') is not null as y")).rows[0].y;
      await db.query(source('supabase/rollbacks/20261211000293_health_and_silent_failures.down.sql'));
      assert.equal(await has(), false);
      // The payment function was renamed by 424, so the rollback, which works by name, leaves its alert in place.
      // Functions written after migration 293 (354, 356, 511, 513, 514, 536, 539, 553 and Plug Track) raise alerts of their own; the rollback only undoes what 293 added.
      const left = await db.query("select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%ops_alert(%' and proname !~ '^(plug|prize|service_prize)_' order by 1");
      assert.deepEqual(left.rows.map((r) => r.proname), ['give_welcome_credit', 'late_charge_check', 'notification_send_test', 'payments_paid_twice', 'price_record_change', 'recruiter_run', 'service_apply_flutterwave_charge_pre424', 'supply_demand_run', 'trust_flag', 'trust_note_own', 'trust_note_row', 'trust_waits', 'watchdog_run_detectors']);
      await db.query(source('supabase/migrations/20261211000293_health_and_silent_failures.sql'));
      assert.equal(await has(), true);
    },
  },
  cleanup,
];
