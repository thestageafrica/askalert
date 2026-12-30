/** Scenario 616: calmer schedules, the refund job off on purpose, and old watchdog rows deleted (migration 530). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';

export const title = 'Calmer jobs and retention: only three schedules change, the refund job is off on purpose, only old watchdog rows go, rollback';
export const ownDatabase = true;
const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000530_calmer_jobs_and_retention${end}`, import.meta.url), 'utf8');
const jobs = async (ctx) => Object.fromEntries((await ctx.admin.query('select jobname, schedule, command from cron.job where jobname is not null')).rows.map((r) => [r.jobname, `${r.schedule} ${r.command.trim()}`]));
const schedules = async (ctx, who) => (await rpc(ctx, who, 'select public.admin_health_overview() as r')).rows.find((r) => r.area === 'schedules');
const clean = async (ctx, n) => (await row(ctx, 'select public.run_history_cleanup($1) r', [n])).r;

export const tests = [
  {
    name: 'only the desk check, Plug Track, the prize draw and the refund job differ from before; the rollback and the migration run again',
    async run(ctx) {
      const now = await jobs(ctx);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      const before = await jobs(ctx);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.deepEqual(await jobs(ctx), now);
      const changed = Object.keys(now).filter((k) => now[k] !== before[k]).sort();
      assert.deepEqual(changed, ['askalert-desk-sla-every-minute', 'askalert-plug-track', 'askalert-prize-draw', 'askalert-process-refunds']);
      assert.deepEqual(changed.map((k) => now[k]), ['*/5 * * * * select public.desk_check_sla();', '*/15 * * * * select public.plug_run();', '*/15 * * * * select public.prize_run();', '*/5 * * * * select public.refund_job_run();']);
      assert.doesNotMatch(readFileSync(new URL('../../../supabase/functions/process-jobs/index.ts', import.meta.url), 'utf8'), /rpc\('desk_check_sla'/, 'the worker that runs each minute does not run it too');
      assert.match(now['askalert-check-refunds'], /^\*\/10 \* \* \* \* select public\.refund_status_check_kick/);
    },
  },
  {
    name: 'the refund job ends quietly while escrow is off, and Health says off on purpose and not red, even after failed runs',
    async run(ctx) {
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const refunds = async () => (await row(ctx, "select md5(coalesce(string_agg(t::text, '' order by t.id), '')) h from public.refunds t")).h;
      const was = await refunds();
      assert.equal((await row(ctx, 'select public.refund_job_run() r')).r, 'off');
      assert.equal(await refunds(), was);
      await assert.rejects(() => rpc(ctx, boss, 'select public.refund_job_run() as r'), /permission denied/);
      await ctx.admin.query("insert into public.schedule_runs (jobname, last_ok_at, last_status) select jobname, now(), 'succeeded' from cron.job where jobname is not null on conflict (jobname) do update set last_ok_at = now(), last_status = 'succeeded'");
      await ctx.admin.query("update public.schedule_runs set last_status = 'failed', last_ok_at = null where jobname = 'askalert-process-refunds'");
      let s = await schedules(ctx, boss);
      const it = () => s.details.find((d) => d.name === 'askalert-process-refunds');
      assert.deepEqual([s.state, s.problems, it().off, it().bad], ['green', 0, true, false]);
      await ctx.admin.query("delete from cron.job where jobname = 'askalert-process-refunds'");
      s = await schedules(ctx, boss);
      assert.deepEqual([s.state, it().off], ['green', true], 'also when it is not scheduled at all');
      await ctx.admin.query("update public.schedule_runs set last_status = 'failed' where jobname = 'askalert-release-payouts'");
      s = await schedules(ctx, boss);
      assert.deepEqual([s.state, s.problems], ['red', 1], 'a job that should run still turns it red');
    },
  },
  {
    name: 'only the watchdog\'s own old rows go, a batch at a time, and every other audit row stays',
    async run(ctx) {
      await ctx.admin.query("delete from public.watchdog_runs");
      await ctx.admin.query("insert into public.watchdog_runs (started_at) select now() - make_interval(days => g) from generate_series(1, 30) g");
      const add = (action, actor, source, days) => ctx.admin.query("insert into public.audit_log (actor, action, table_name, payload, created_at) select $2, $1, 't616', jsonb_build_object('source', $3::text), now() - make_interval(days => $4) from generate_series(1, 10)", [action, actor, source, days]);
      for (const a of ['watchdog_run', 'watchdog_second_wave', 'watchdog_mark_shortlist', 'watchdog_requeue_outbox']) { await add(a, 'system', 'watchdog', 8); await add(a, 'system', 'watchdog', 6); }
      await add('watchdog_run', 'a-person', 'watchdog', 90);
      await add('watchdog_settings_changed', 'system', 'watchdog', 90);
      await add('feature_switch_changed', 'system', 'admin', 900);
      const others = async () => (await row(ctx, "select count(*)::int n from public.audit_log where not (action in ('watchdog_run', 'watchdog_second_wave', 'watchdog_mark_shortlist', 'watchdog_requeue_outbox') and actor = 'system')")).n;
      const kept = await others();
      const first = await clean(ctx, 12);
      assert.deepEqual([first.watchdog_runs, first.watchdog_audit], [12, 12]);
      const next = await clean(ctx, 500);
      assert.ok([4, 5].includes(next.watchdog_runs));
      assert.equal(next.watchdog_audit, 28);
      const last = await clean(ctx, 500);
      assert.deepEqual([last.watchdog_runs, last.watchdog_audit], [0, 0]);
      assert.equal(await others(), kept);
      assert.equal((await row(ctx, "select count(*)::int n from public.audit_log where table_name = 't616' and created_at > now() - interval '7 days'")).n, 40);
    },
  },
];
