-- Rollback for 20261211000528_run_history_cleanup.sql. Rows already deleted do not come back: they were only a log of past runs.
do $$ begin
  perform cron.unschedule('askalert-run-history-cleanup');
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end $$;
drop function if exists public.run_history_cleanup(integer);
