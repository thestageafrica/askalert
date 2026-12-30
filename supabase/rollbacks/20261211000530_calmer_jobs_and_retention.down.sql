-- Rollback for 20261211000530_calmer_jobs_and_retention.sql. Deleted watchdog rows do not come back.
-- askalert-process-refunds stays switched off: its old command failed at every run, so it is not put back.
do $$ begin
  perform cron.schedule('askalert-desk-sla-every-minute', '* * * * *', $job$select public.desk_check_sla();$job$);
  perform cron.schedule('askalert-plug-track', '*/5 * * * *', $job$select public.plug_run();$job$);
  perform cron.schedule('askalert-prize-draw', '*/5 * * * *', $job$select public.prize_run();$job$);
  perform cron.unschedule('askalert-process-refunds');
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $$;

select public.migration_patch('530 down', 'public.health_part(text)', array[
  $b$    select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'last_good_at', ok_at, 'bad', late and not off, 'off', off) order by jobname), '[]'::jsonb),
           count(*) filter (where late and not off), count(*) filter (where ok_at is null and not late and not off), min(ok_at) filter (where not off)
      into v_cron, n_a, n_b, v_good
      from (select j.jobname, r.last_ok_at as ok_at, j.off, coalesce(r.last_status = 'failed', false) or coalesce(r.last_ok_at < v_now - make_interval(mins => j.every_min * 3 + 5), false) as late
              from (select l.jobname, l.every_min, l.jobname in (select o.jobname from public.schedule_off_list() o) as off from public.schedule_list() l
                    union all select o.jobname, 1440, true from public.schedule_off_list() o where o.jobname not in (select l.jobname from public.schedule_list() l)) j
              left join public.schedule_runs r on r.jobname = j.jobname) x;
$b$,
  $a$    select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'last_good_at', ok_at, 'bad', coalesce(late, false)) order by jobname), '[]'::jsonb),
           count(*) filter (where late), count(*) filter (where ok_at is null and not coalesce(late, false)), min(ok_at)
      into v_cron, n_a, n_b, v_good
      from (select j.jobname, r.last_ok_at as ok_at, coalesce(r.last_status = 'failed', false) or coalesce(r.last_ok_at < v_now - make_interval(mins => j.every_min * 3 + 5), false) as late
              from public.schedule_list() j left join public.schedule_runs r on r.jobname = j.jobname) x;
$a$]);
create or replace function public.run_history_cleanup(p_batch integer default 5000)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cut timestamptz := now() - interval '2 days'; v_n integer := least(greatest(coalesce(p_batch, 5000), 1), 20000); v_runs integer := 0; v_replies integer := 0;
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
  return jsonb_build_object('runs', v_runs, 'replies', v_replies);
end;
$$;
drop index if exists public.watchdog_runs_started_idx;
drop function if exists public.schedule_off_list();
drop function if exists public.refund_job_run();
drop function if exists public.escrow_on();
