/**
 * Scenario 177: nothing scheduled or stored in the database relies on an app.* setting that no migration provisions,
 * and every job that calls an Edge Function reads the one source that works (public.app_runtime_config).
 * Values used here are made-up test values; none is printed.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { newBuyer } from '../p13x-fixtures.mjs';

export const title = 'One source for the functions address and the cron secret; no unprovisioned app.* setting';

const MIGRATIONS = new URL('../../../supabase/migrations/', import.meta.url);
const READS_APP_SETTING = /current_setting\(\s*'app\.[a-z_.]+'/i;
const PROVISIONS = /(set_config\(\s*'app\.|alter\s+(database|role)[^;]*\bset\s+app\.)/i;

/**
 * Known and deliberately NOT fixed. Each entry needs its reason; the guard fails if an entry stops reading an app.* setting
 * (remove it then), and fails for anything not listed.
 */
const KNOWN_FUNCTIONS = {
  notification_send_test: 'the old test push; the browser can no longer call it (migration 130) and the settings page uses send-test-push.',
};
const KNOWN_JOBS = {
  'askalert-process-refunds': 'has never run; refunds stay a manual admin review for the pilot, so it is not scheduled.',
};

const files = () => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();

async function withHttpLog(admin, fn) {
  await admin.query('create table if not exists public.zz_http_log (url text, headers jsonb, body jsonb)');
  await admin.query('truncate public.zz_http_log');
  await admin.query(`create or replace function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
      headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000)
      returns bigint language plpgsql as $f$ begin insert into public.zz_http_log values (url, headers, body); return 1; end $f$`);
  try {
    return await fn();
  } finally {
    await admin.query(`create or replace function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
      headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000)
      returns bigint language sql as $f$ select 1::bigint $f$`);
    await admin.query('drop table public.zz_http_log');
  }
}

async function withConfig(admin, rows, fn) {
  const keys = Object.keys(rows);
  const before = (await admin.query('select key, value from public.app_runtime_config where key = any($1)', [keys])).rows;
  await admin.query('delete from public.app_runtime_config where key = any($1)', [keys]);
  for (const [k, v] of Object.entries(rows)) {
    await admin.query('insert into public.app_runtime_config (key, value) values ($1, $2)', [k, v]);
  }
  try {
    return await fn();
  } finally {
    await admin.query('delete from public.app_runtime_config where key = any($1)', [keys]);
    for (const r of before) await admin.query('insert into public.app_runtime_config (key, value) values ($1, $2)', [r.key, r.value]);
  }
}

export const tests = [
  {
    name: 'no function in the database reads an app.* setting or calls the pg_net schema',
    async run({ admin }) {
      const bad = (await admin.query(
        `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.prokind = 'f'
            and (p.prosrc ~* 'current_setting\\(\\s*''app\\.' or p.prosrc ~* 'pg_net\\.')`,
      )).rows.map((r) => r.proname);
      const unknown = bad.filter((n) => !(n in KNOWN_FUNCTIONS));
      assert.deepEqual(unknown, [], `functions reading an unprovisioned app setting: ${unknown.join(', ')}`);
      const stale = Object.keys(KNOWN_FUNCTIONS).filter((n) => !bad.includes(n));
      assert.deepEqual(stale, [], `known entries that no longer read an app setting (remove them): ${stale.join(', ')}`);
    },
  },
  {
    name: 'no scheduled job reads an app.* setting (cron.job as it stands, and the last definition of each job in the migrations)',
    async run({ admin }) {
      const live = (await admin.query('select jobname, command from cron.job')).rows.filter((j) => READS_APP_SETTING.test(j.command) || /pg_net\./.test(j.command));
      const liveUnknown = live.map((j) => j.jobname).filter((n) => !(n in KNOWN_JOBS));
      assert.deepEqual(liveUnknown, [], `scheduled jobs reading an app setting: ${liveUnknown.join(', ')}`);
      // Last definition of each job name in migration order.
      const last = new Map();
      for (const f of files()) {
        const text = readFileSync(join(MIGRATIONS.pathname.replace(/^\/([A-Za-z]:)/, '$1'), f), 'utf8');
        for (const m of text.matchAll(/cron\.schedule\(\s*'([a-z0-9-]+)'[\s\S]*?(?=cron\.schedule\(|$)/gi)) last.set(m[1], { file: f, text: m[0] });
      }
      const offenders = [...last].filter(([, v]) => READS_APP_SETTING.test(v.text)).filter(([name]) => !(name in KNOWN_JOBS)).map(([name, v]) => `${name} (${v.file})`);
      assert.deepEqual(offenders, [], `jobs whose last definition reads an app setting: ${offenders.join(', ')}`);
    },
  },
  {
    name: 'a migration after 125 that reads an app.* setting must also provision it, or this fails',
    async run() {
      const dir = MIGRATIONS.pathname.replace(/^\/([A-Za-z]:)/, '$1');
      const offenders = files()
        .filter((f) => Number(f.slice(8, 14)) > 125 || f.startsWith('20261211000') && Number(f.slice(11, 14)) > 125)
        .filter((f) => {
          const t = readFileSync(join(dir, f), 'utf8');
          return READS_APP_SETTING.test(t) && !PROVISIONS.test(t);
        });
      assert.deepEqual(offenders, []);
    },
  },
  {
    name: 'call_edge_function does nothing when the table is empty, and posts with the address, bearer and cron secret when it is filled',
    async run({ admin }) {
      await withHttpLog(admin, async () => {
        await admin.query("delete from public.app_runtime_config where key in ('functions_base_url','functions_auth_bearer','functions_anon_key','cron_shared_secret')");
        const none = (await admin.query("select public.call_edge_function('process-jobs?reconcile=1') as r")).rows[0].r;
        assert.equal(none, null);
        assert.equal(Number((await admin.query('select count(*) from public.zz_http_log')).rows[0].count), 0);
        const secret = `s-${randomUUID()}`;
        const bearer = `b-${randomUUID()}`;
        await withConfig(admin, { functions_base_url: 'https://example.test/functions/v1/', functions_auth_bearer: bearer, cron_shared_secret: secret }, async () => {
          const sent = (await admin.query(`select public.call_edge_function('process-jobs?reconcile=1', '{"reconcile":true}') as r`)).rows[0].r;
          assert.equal(Number(sent), 1);
          const row = (await admin.query('select url, headers, body from public.zz_http_log')).rows[0];
          assert.equal(row.url, 'https://example.test/functions/v1/process-jobs?reconcile=1');
          assert.equal(row.headers['x-askalert-cron-secret'], secret);
          assert.equal(row.headers.authorization, `Bearer ${bearer}`);
          assert.deepEqual(row.body, { reconcile: true });
          assert.equal((await admin.query('select public.runtime_supabase_url() as u')).rows[0].u, 'https://example.test');
        });
      });
    },
  },
  {
    name: 'the two reconcile jobs call call_edge_function with the paths process-jobs handles; the refund job ends quietly',
    async run({ admin }) {
      const jobs = Object.fromEntries((await admin.query('select jobname, command from cron.job')).rows.map((j) => [j.jobname, j.command]));
      assert.match(jobs['reconcile-stuck-payments'], /call_edge_function\('process-jobs\?reconcile=1'/);
      assert.match(jobs['reconcile-processing-payments'], /call_edge_function\('process-jobs\?reconcile_processing=1'/);
      if ('askalert-process-refunds' in jobs) {
        assert.ok(!/call_edge_function/.test(jobs['askalert-process-refunds']), 'the refund job was left alone');
        assert.match(jobs['askalert-process-refunds'], /^\s*select public\.refund_job_run\(\);\s*$/, 'migration 530: it ends quietly while escrow is off');
      }
    },
  },
  {
    name: 'notify() no longer posts to anything from the database or reads an app.* setting (migration 133 queues the push instead); the helpers are not callable by a browser role',
    async run({ admin, as }) {
      const buyer = await newBuyer(admin);
      const evt = (await admin.query(`select event_key from public.notification_templates where channels ? 'push' and event_key = 'avatar.approved'`)).rows[0];
      assert.ok(evt, 'a push template exists');
      await withHttpLog(admin, async () => {
        await withConfig(admin, { functions_base_url: 'https://example.test/functions/v1', functions_auth_bearer: 'b-test', cron_shared_secret: 's-test' }, async () => {
          await admin.query('select public.notify($1, $2, $3)', [buyer, 'buyer', evt.event_key]);
          const row = (await admin.query('select url, headers, body from public.zz_http_log')).rows[0];
          assert.equal(row, undefined, 'notify posted nothing');
          const def = (await admin.query("select pg_get_functiondef('public.notify(text,text,text,jsonb,text,text,text,text)'::regprocedure) as d")).rows[0].d;
          assert.ok(!/pg_net|current_setting/.test(def), 'notify has no dead pg_net call and reads no app setting');
        });
      });
      for (const fn of ['public.call_edge_function(\'x\')', 'public.runtime_cron_secret()', 'public.runtime_supabase_url()']) {
        await assert.rejects(() => as({ role: 'authenticated', sub: buyer }, (c) => c.query(`select ${fn}`)), /permission denied/);
      }
    },
  },
  {
    name: 'the rollback puts the old functions and jobs back, and applying the migration again restores them',
    async run({ admin }) {
      const dir = MIGRATIONS.pathname.replace(/^\/([A-Za-z]:)/, '$1');
      const up = readFileSync(join(dir, '20261211000125_runtime_config_one_source.sql'), 'utf8');
      const down = readFileSync(join(dir, '..', 'rollbacks', '20261211000125_runtime_config_one_source.down.sql'), 'utf8');
      const readers = async () => (await admin.query(
        `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.prokind = 'f' and p.proname not in ('call_edge_function','runtime_cron_secret','runtime_supabase_url')
            and p.prosrc ~* 'current_setting\\(\\s*''app\\.' order by 1`)).rows.map((r) => r.proname);
      try {
        await admin.query(down);
        // refund_status_check_kick was written later (295) on the shared helper, so this rollback rewrites it as well.
        assert.deepEqual(await readers(), ['notification_send_test', 'refund_status_check_kick', 'request_avatar_upload']);
        assert.equal((await admin.query("select to_regproc('public.call_edge_function') as f")).rows[0].f, null);
      } finally {
        await admin.query(up);
      }
      assert.deepEqual(await readers(), ['notification_send_test'], 'only the one known function reads an app setting');
    },
  },
];
