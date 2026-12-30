/** Scenario 614: the scheduler's history and pg_net's replies are deleted after 2 days, in small batches (migration 528). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';

export const title = 'Run history cleanup: only rows over 2 days old, a batch at a time, not for staff, rollback';
export const ownDatabase = true;
const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000528_run_history_cleanup${end}`, import.meta.url), 'utf8');
const clean = async (ctx, n) => { const { runs, replies } = (await row(ctx, 'select public.run_history_cleanup($1) r', [n])).r; return { runs, replies }; };

export const tests = [
  {
    name: 'old rows go in batches and new ones stay',
    async run(ctx) {
      const made = !(await row(ctx, "select to_regclass('net._http_response') t")).t;
      await ctx.admin.query('create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, start_time timestamptz, end_time timestamptz)');
      if (made) await ctx.admin.query('create table net._http_response (id bigint, created timestamptz not null default now())');
      const hours = "select now() - make_interval(hours => 100 - g) as at from generate_series(1, 100) g";
      await ctx.admin.query(`insert into cron.job_run_details (jobid, status, start_time, end_time) select 1, 'succeeded', at, at from (${hours}) x`);
      await ctx.admin.query(`insert into net._http_response (id, created) select 1, at from (${hours}) x`);
      assert.deepEqual(await clean(ctx, 30), { runs: 30, replies: 30 });
      const second = await clean(ctx, 500);
      assert.ok(second.runs >= 20 && second.runs <= 22, JSON.stringify(second));
      assert.deepEqual(await clean(ctx, 500), { runs: 0, replies: 0 });
      for (const [t, col] of [['cron.job_run_details', 'end_time'], ['net._http_response', 'created']]) {
        const left = await row(ctx, `select count(*)::int n, bool_and(${col} > now() - interval '2 days 1 minute') ok from ${t}`);
        assert.ok(left.ok && left.n >= 47, t);
      }
      await ctx.admin.query('drop table cron.job_run_details');
      if (made) await ctx.admin.query('drop table net._http_response');
      assert.deepEqual(await clean(ctx, 500), { runs: 0, replies: 0 }, 'nothing to do where the tables do not exist');
    },
  },
  {
    name: 'staff cannot call it, and the rollback removes it and its job',
    async run(ctx) {
      const boss = await createAdmin(ctx.admin, 'admin_super');
      await assert.rejects(() => rpc(ctx, boss, 'select public.run_history_cleanup() as r'), /permission denied/);
      const job = async () => (await row(ctx, "select count(*)::int n from cron.job where jobname = 'askalert-run-history-cleanup'")).n;
      assert.equal(await job(), 1);
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      assert.equal(await job(), 0);
      await ctx.admin.query(file('migrations', '.sql'));
      assert.equal(await job(), 1);
    },
  },
];
