-- Deletes the scheduler's run history and the replies kept by pg_net once they are 2 days old.
-- Off-peak: every 5 minutes from 3:00 to 3:55 in Lagos, 5,000 rows at a time, each its own transaction. About 12,000 runs are added a day.
-- The Health page keeps its own note of the last run of each job (migration 527), so it loses nothing.
-- Down: supabase/rollbacks/20261211000528_run_history_cleanup.down.sql

create function public.run_history_cleanup(p_batch integer default 5000)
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
revoke all on function public.run_history_cleanup(integer) from public, anon, authenticated;
grant execute on function public.run_history_cleanup(integer) to service_role;

do $$ begin
  perform cron.schedule('askalert-run-history-cleanup', '*/5 2 * * *', $job$select public.run_history_cleanup();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $$;
