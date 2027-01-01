/** Scenario 639: a scheduled job that names a schema or a function that does not exist fails here, and the refund timer reaches its function when it is on. */
import assert from 'node:assert/strict';
import { row } from '../p44-fixtures.mjs';

export const title = 'Scheduled jobs: each one names a schema and a function that exist, also inside the function it calls; the refund timer is off and reaches the refund function when on';
export const ownDatabase = true;

/** Names like net.http_post( in a text, without comments and quoted words. */
const named = (sql) => [...sql.replace(/--.*$/gm, '').replace(/'(?:[^']|'')*'/g, "''").matchAll(/(?<![\w.])([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(/g)].map((m) => [m[1], m[2]]);
async function missing(ctx) {
  const jobs = (await ctx.admin.query('select jobname, command from cron.job')).rows;
  const known = new Set((await ctx.admin.query("select n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace")).rows.map((r) => r.f));
  const bodies = new Map((await ctx.admin.query("select p.proname, string_agg(p.prosrc, E'\\n') s from pg_proc p where p.pronamespace = 'public'::regnamespace group by 1")).rows.map((r) => [r.proname, r.s]));
  const bad = [];
  for (const job of jobs) {
    const first = named(job.command);
    if (!first.length) bad.push(`${job.jobname}: calls no function`);
    const inside = first.flatMap(([schema, fn]) => (schema === 'public' ? [...(bodies.get(fn) ?? '').matchAll(/\b(?:perform|select|:=)\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(/gi)].map((m) => [m[1], m[2]]) : []));
    for (const [schema, fn] of [...first, ...inside]) if (!known.has(`${schema}.${fn}`)) bad.push(`${job.jobname}: ${schema}.${fn}`);
  }
  return bad;
}

export const tests = [
  {
    name: 'every job names things that exist, and the old refund job would have been caught',
    async run(ctx) {
      assert.ok((await row(ctx, 'select count(*)::int n from cron.job')).n > 30);
      assert.deepEqual(await missing(ctx), []);
      await ctx.admin.query("select cron.schedule('t639', '*/5 * * * *', $j$select pg_net.http_post(url := 'x');$j$)");
      assert.deepEqual(await missing(ctx), ['t639: pg_net.http_post']);
      await ctx.admin.query("select cron.unschedule('t639')");
    },
  },
  {
    name: 'the refund timer: nothing while payments of this kind are off; with both locks open it calls the refund function once, for a status check only',
    async run(ctx) {
      const { admin } = ctx;
      const command = (await row(ctx, "select command from cron.job where jobname = 'askalert-process-refunds'")).command;
      const money = async () => (await row(ctx, "select md5(coalesce((select string_agg(r::text, '' order by r.id) from public.refunds r), '') || coalesce((select string_agg(a::text, '' order by a.id) from public.refund_attempts a), '')) h")).h;
      await admin.query('begin');
      try {
        await admin.query('create table public.t639_calls (url text, body jsonb)');
        // The stand-in for the scheduler's web call keeps what it was asked to send. Nothing leaves this computer.
        await admin.query(`create or replace function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000)
          returns bigint language sql as $f$ insert into public.t639_calls values (url, body) returning 1::bigint $f$`);
        await admin.query("insert into public.app_runtime_config (key, value) values ('functions_base_url', 'https://example.test/functions/v1'), ('functions_auth_bearer', 'test'), ('cron_shared_secret', 'test') on conflict (key) do update set value = excluded.value");
        await admin.query('set local session_replication_role = replica');
        await admin.query("insert into public.refund_attempts (payment_id, refund_ids, amount_minor, reference, method, state, created_at) values (gen_random_uuid(), array[gen_random_uuid()], 1000, 't639', 'provider', 'sending', now() - interval '2 days')");
        await admin.query('set local session_replication_role = origin');
        const before = await money();
        const calls = async () => (await admin.query('select * from public.t639_calls')).rows;
        await admin.query(command);
        assert.deepEqual(await calls(), [], 'off: it ends by itself, even if someone switches the timer on');
        await admin.query("insert into public.app_settings (key, value) values ('payment.escrow_enabled', '{\"enabled\":true}') on conflict (key) do update set value = excluded.value");
        await admin.query(command);
        assert.deepEqual(await calls(), [{ url: 'https://example.test/functions/v1/refund-payment', body: { action: 'check_stale' } }]);
        assert.equal(await money(), before, 'no amount and no state changed');
        await admin.query("update public.app_settings set value = '{\"enabled\":false}' where key = 'payment.escrow_enabled'");
        await admin.query(command);
        assert.equal((await calls()).length, 1, 'off again');
      } finally { await admin.query('rollback'); }
    },
  },
];
