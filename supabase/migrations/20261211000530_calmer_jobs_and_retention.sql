-- Calmer schedules, one job that is off on purpose, and old watchdog rows deleted.
-- a. The desk check runs every 5 minutes (process-jobs did the same check each minute; it no longer does). Plug Track and the prize draw run every 15 minutes.
-- b. askalert-process-refunds failed at every run, because it called a schema that does not exist. It is now switched off in the scheduler. If someone
--    switches it on, it ends quietly while escrow is off. It never sends money: with escrow on it only asks for the status of refunds already sent,
--    as askalert-check-refunds does every 10 minutes. Health shows it as off on purpose.
-- c. The nightly cleanup also deletes watchdog_runs after 14 days and the watchdog's own rows in audit_log after 7 days. No other audit row is touched.
-- No other schedule changes. Down: supabase/rollbacks/20261211000530_calmer_jobs_and_retention.down.sql

-- The database cannot read the ESCROW_ENABLED secret, so this says it here. No row means off.
create function public.escrow_on()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> 'enabled' from public.app_settings where key = 'payment.escrow_enabled') = 'true', false);
$$;
revoke all on function public.escrow_on() from public, anon, authenticated;

create function public.refund_job_run()
returns text language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not public.escrow_on() then return 'off'; end if;
  perform public.refund_status_check_kick();
  return 'checked';
end;
$$;
revoke all on function public.refund_job_run() from public, anon, authenticated;

-- Jobs that are off on purpose. Health does not count them as failing.
create function public.schedule_off_list()
returns table (jobname text) language sql stable security definer set search_path = public as $$
  select 'askalert-process-refunds'::text where not public.escrow_on();
$$;
revoke all on function public.schedule_off_list() from public, anon, authenticated;

select public.migration_patch('530', 'public.health_part(text)', array[
  $a$    select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'last_good_at', ok_at, 'bad', coalesce(late, false)) order by jobname), '[]'::jsonb),
           count(*) filter (where late), count(*) filter (where ok_at is null and not coalesce(late, false)), min(ok_at)
      into v_cron, n_a, n_b, v_good
      from (select j.jobname, r.last_ok_at as ok_at, coalesce(r.last_status = 'failed', false) or coalesce(r.last_ok_at < v_now - make_interval(mins => j.every_min * 3 + 5), false) as late
              from public.schedule_list() j left join public.schedule_runs r on r.jobname = j.jobname) x;
$a$,
  $b$    select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'last_good_at', ok_at, 'bad', late and not off, 'off', off) order by jobname), '[]'::jsonb),
           count(*) filter (where late and not off), count(*) filter (where ok_at is null and not late and not off), min(ok_at) filter (where not off)
      into v_cron, n_a, n_b, v_good
      from (select j.jobname, r.last_ok_at as ok_at, j.off, coalesce(r.last_status = 'failed', false) or coalesce(r.last_ok_at < v_now - make_interval(mins => j.every_min * 3 + 5), false) as late
              from (select l.jobname, l.every_min, l.jobname in (select o.jobname from public.schedule_off_list() o) as off from public.schedule_list() l
                    union all select o.jobname, 1440, true from public.schedule_off_list() o where o.jobname not in (select l.jobname from public.schedule_list() l)) j
              left join public.schedule_runs r on r.jobname = j.jobname) x;
$b$]);

create index if not exists watchdog_runs_started_idx on public.watchdog_runs (started_at);

create or replace function public.run_history_cleanup(p_batch integer default 5000)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cut timestamptz := now() - interval '2 days'; v_n integer := least(greatest(coalesce(p_batch, 5000), 1), 20000); v_runs integer := 0; v_replies integer := 0; v_watch integer := 0; v_audit integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if to_regclass('cron.job_run_details') is not null then
    -- The oldest rows by number, found by the primary key. The date is checked on those only, so nothing scans the table.
    execute 'delete from cron.job_run_details d using (select runid from cron.job_run_details order by runid limit $1) o where d.runid = o.runid and coalesce(d.end_time, d.start_time) < $2' using v_n, v_cut;
    get diagnostics v_runs = row_count;
  end if;
  if to_regclass('net._http_response') is not null then
    execute 'delete from net._http_response r using (select ctid as at from net._http_response where created < $2 order by created limit $1) o where r.ctid = o.at' using v_n, v_cut;
    get diagnostics v_replies = row_count;
  end if;
  delete from public.watchdog_runs w using (select id from public.watchdog_runs where started_at < now() - interval '14 days' order by started_at limit v_n) o where w.id = o.id;
  get diagnostics v_watch = row_count;
  -- Only what the watchdog wrote about itself: these four actions, by the system, marked as from the watchdog.
  delete from public.audit_log a using (
    select x.id from unnest(array['watchdog_run', 'watchdog_second_wave', 'watchdog_mark_shortlist', 'watchdog_requeue_outbox']) k(action),
      lateral (select l.id from public.audit_log l where l.action = k.action and l.created_at < now() - interval '7 days' and l.actor = 'system' and l.payload ->> 'source' = 'watchdog'
                order by l.created_at limit v_n) x limit v_n) o where a.id = o.id;
  get diagnostics v_audit = row_count;
  return jsonb_build_object('runs', v_runs, 'replies', v_replies, 'watchdog_runs', v_watch, 'watchdog_audit', v_audit);
end;
$$;

do $$ begin
  perform cron.schedule('askalert-desk-sla-every-minute', '*/5 * * * *', $job$select public.desk_check_sla();$job$);
  perform cron.schedule('askalert-plug-track', '*/15 * * * *', $job$select public.plug_run();$job$);
  perform cron.schedule('askalert-prize-draw', '*/15 * * * *', $job$select public.prize_run();$job$);
  perform cron.schedule('askalert-process-refunds', '*/5 * * * *', $job$select public.refund_job_run();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $$;
do $$ begin
  perform cron.alter_job(jobid, active := false) from cron.job where jobname = 'askalert-process-refunds';
exception when undefined_function or undefined_table or invalid_schema_name then
  raise notice 'askalert-process-refunds stays scheduled and ends quietly: %', sqlerrm;
end $$;
