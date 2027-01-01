/** Scenario 639: a call to a schema that does not exist, from any function or scheduled job, fails here; so does a job that names a missing function. */
import assert from 'node:assert/strict';
import { row } from '../p44-fixtures.mjs';

export const title = 'No function and no scheduled job calls a schema that does not exist, and each job names a function that exists; the refund timer is off and reaches the refund function when on';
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

/** Every function body outside the database's own schemas, and every job: a call like name.fn( whose schema is not there. */
async function unknownSchemas(ctx) {
  const schemas = new Set((await ctx.admin.query('select nspname from pg_namespace')).rows.map((r) => r.nspname));
  const { rows } = await ctx.admin.query(`select n.nspname || '.' || p.proname as name, p.prosrc as body from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      join pg_language l on l.oid = p.prolang where l.lanname in ('plpgsql', 'sql') and n.nspname not in ('pg_catalog', 'information_schema')
     union all select jobname, command from cron.job`);
  const bad = new Set();
  for (const r of rows) {
    const code = r.body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '').replace(/'(?:[^']|'')*'/g, "''");
    for (const [schema, fn] of named(code)) if (!schemas.has(schema)) bad.add(`${r.name}: ${schema}.${fn}`);
  }
  return [...bad].sort();
}

export const tests = [
  {
    name: 'no function body and no job calls a schema that does not exist',
    async run(ctx) {
      assert.deepEqual(await unknownSchemas(ctx), []);
      await ctx.admin.query("create function public.t639_bad() returns void language plpgsql as $f$ begin perform pg_net.http_post(url := 'x'); end $f$");
      assert.deepEqual(await unknownSchemas(ctx), ['public.t639_bad: pg_net.http_post']);
      await ctx.admin.query('drop function public.t639_bad()');
    },
  },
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
