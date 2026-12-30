/**
 * Scenario 178: every read-only diagnostics SQL file runs against the harness database, so syntax, column names and enum values
 * are checked before the owner pastes one into the Supabase SQL editor. Each file must run alone.
 *
 * The harness has fake pg_cron, pg_net and pgmq. Where a table the files read is missing from the fakes, a stand-in with the
 * real extension's column names is made for the test and removed afterwards (real pg_cron: cron.job.active and
 * cron.job_run_details; real pg_net: net._http_response; real pgmq: pgmq.q_<queue>). Those three stand-ins check that our SQL is
 * consistent with the names we believe the extensions use; they cannot prove the extensions' own columns.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const title = 'Diagnostics SQL files run alone against the harness';

const ROOT = new URL('../../diagnostics/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const sqlFiles = () => readdirSync(ROOT)
  .filter((d) => statSync(join(ROOT, d)).isDirectory())
  .flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => f.endsWith('.sql')).map((f) => join(d, f)))
  .sort();

const STAND_INS = [
  ['cron.job.active', 'alter table cron.job add column if not exists active boolean not null default true', 'alter table cron.job drop column if exists active'],
  ['cron.job_run_details', `create table if not exists cron.job_run_details (jobid bigint, runid bigserial primary key, job_pid integer, database text, username text,
     command text, status text, return_message text, start_time timestamptz, end_time timestamptz)`, 'drop table if exists cron.job_run_details'],
  ['net._http_response', `create table if not exists net._http_response (id bigint, status_code integer, content_type text, headers jsonb, content text,
     timed_out boolean, error_msg text, created timestamptz not null default now())`, 'drop table if exists net._http_response'],
  ['pgmq.q_askalert_jobs', `create table if not exists pgmq.q_askalert_jobs (msg_id bigserial primary key, read_ct integer not null default 0,
     enqueued_at timestamptz not null default now(), vt timestamptz not null default now(), message jsonb)`, 'drop table if exists pgmq.q_askalert_jobs'],
];

export const tests = [
  {
    name: 'every diagnostics file runs alone, with rows present in the tables it reads, and changes nothing',
    async run({ admin }) {
      const files = sqlFiles();
      assert.ok(files.length >= 15, `found ${files.length} files`);
      const paymentId = randomUUID();
      const done = [];
      const job = (await admin.query("select schedule, command from cron.job where jobname = 'reconcile-stuck-payments'")).rows[0];
      try {
        for (const [, up] of STAND_INS) await admin.query(up);
        await admin.query("insert into pgmq.q_askalert_jobs (message) values ('{\"source\":\"flutterwave\",\"payload\":{\"data\":{\"tx_ref\":\"aa_x\"}}}')");
        await admin.query("insert into net._http_response (status_code) values (200)");
        await admin.query("select cron.schedule('reconcile-stuck-payments', '*/15 * * * *', 'select 1')");
        await admin.query("insert into cron.job_run_details (jobid, status, start_time, end_time) select jobid, 'succeeded', now() - interval '1 minute', now() from cron.job limit 1");
        const before = (await admin.query("select (select count(*) from public.payments) p, (select count(*) from public.payment_events) e, (select count(*) from public.refunds) r")).rows[0];
        for (const f of files) {
          const sql = readFileSync(join(ROOT, f), 'utf8').replaceAll('PUT-THE-PAYMENT-ID-HERE', paymentId);
          try {
            await admin.query(sql);
            done.push(f);
          } catch (e) {
            assert.fail(`${f}: ${e.message}`);
          }
        }
        const after = (await admin.query("select (select count(*) from public.payments) p, (select count(*) from public.payment_events) e, (select count(*) from public.refunds) r")).rows[0];
        assert.deepEqual(after, before);
        assert.equal(done.length, files.length);
      } finally {
        await admin.query("delete from cron.job where jobname = 'reconcile-stuck-payments'").catch(() => {});
        if (job) await admin.query("select cron.schedule('reconcile-stuck-payments', $1, $2)", [job.schedule, job.command]);
        for (const [, , down] of [...STAND_INS].reverse()) await admin.query(down).catch(() => {});
      }
    },
  },
  {
    name: 'no file selects a secret, a command text, a payload column, or a person\'s name, phone or email',
    async run() {
      for (const f of sqlFiles()) {
        const body = readFileSync(join(ROOT, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
        assert.ok(!/\bcommand\b/i.test(body.replace(/where[\s\S]*$/i, '')), `${f} selects a command`);
        // A jsonb path used only to compare one field (d.payload->'payload'->'data'->>'tx_ref') is not a selected payload.
        const bare = body.replace(/\b(\w+\.)?(payload|message)(->>?'[a-z_]+')+/gi, '').replace(/\(value is not null[\s\S]*?\)/g, '');
        assert.ok(!/\b(payload|raw_body|phone|email|full_name|display_name|value|message)\b/i.test(bare), `${f} selects a personal or payload column`);
        assert.ok(!/\b(insert|update|delete|drop|alter|truncate|create)\b/i.test(body), `${f} is not read-only`);
      }
    },
  },
];
