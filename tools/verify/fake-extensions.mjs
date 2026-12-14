import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Small fake versions of pg_cron, pg_net and pgmq. Plain Postgres does not ship them, and the
 * migrations create them with `create extension`. These let the migrations run unchanged.
 * They only record calls. They do not schedule, send or queue anything for real.
 */
const FAKES = {
  pg_cron: `
create schema cron;
create table cron.job (
  jobid bigserial primary key,
  jobname text,
  schedule text not null,
  command text not null
);
create function cron.schedule(job_name text, schedule text, command text)
returns bigint language plpgsql as $f$
declare v_id bigint;
begin
  delete from cron.job where jobname = job_name;
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command) returning jobid into v_id;
  return v_id;
end $f$;
create function cron.schedule(schedule text, command text)
returns bigint language sql as $f$
  insert into cron.job (schedule, command) values (schedule, command) returning jobid
$f$;
create function cron.unschedule(job_id bigint)
returns boolean language plpgsql as $f$
begin
  delete from cron.job where jobid = job_id;
  return found;
end $f$;
create function cron.unschedule(job_name text)
returns boolean language plpgsql as $f$
begin
  delete from cron.job where jobname = job_name;
  return found;
end $f$;
`,
  pg_net: `
create schema net;
create function net.http_post(
  url text,
  body jsonb default '{}'::jsonb,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb,
  timeout_milliseconds integer default 5000
) returns bigint language sql as $f$ select 1::bigint $f$;
create function net.http_get(
  url text,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb,
  timeout_milliseconds integer default 5000
) returns bigint language sql as $f$ select 1::bigint $f$;
`,
  pgmq: `
create schema pgmq;
create table pgmq.q (
  msg_id bigserial primary key,
  queue_name text not null,
  read_ct integer not null default 0,
  enqueued_at timestamptz not null default now(),
  vt timestamptz not null default now(),
  message jsonb
);
create type pgmq.message_record as (
  msg_id bigint, read_ct integer, enqueued_at timestamptz, vt timestamptz, message jsonb
);
create function pgmq.create(queue_name text) returns void language sql as $f$ select 1 $f$;
create function pgmq.send(queue_name text, msg jsonb, delay integer default 0)
returns bigint language sql as $f$
  insert into pgmq.q (queue_name, message, vt) values (queue_name, msg, now() + make_interval(secs => delay))
  returning msg_id
$f$;
create function pgmq.read(queue_name text, vt integer, qty integer)
returns setof pgmq.message_record language sql as $f$
  select null::bigint, null::integer, null::timestamptz, null::timestamptz, null::jsonb where false
$f$;
create function pgmq.set_vt(queue_name text, msg_id bigint, vt integer) returns void language sql as $f$
  update pgmq.q set vt = now() + make_interval(secs => $3) where queue_name = $1 and msg_id = $2 $f$;
create function pgmq.delete(queue_name text, msg_id bigint)
returns boolean language sql as $f$ select true $f$;
`,
};

/** Write the fake extension files into the embedded Postgres share directory. */
export function installFakeExtensions(shareExtensionDir) {
  mkdirSync(shareExtensionDir, { recursive: true });
  for (const [name, script] of Object.entries(FAKES)) {
    writeFileSync(
      join(shareExtensionDir, `${name}.control`),
      `comment = 'fake ${name} for pre-deploy checks'\ndefault_version = '1.0'\nrelocatable = false\n`,
    );
    writeFileSync(join(shareExtensionDir, `${name}--1.0.sql`), script);
  }
}
