-- Rollback for 20261211000526_admin_dashboard.sql. Only counts are lost, and they can be counted again.
do $$ begin
  perform cron.unschedule('askalert-dashboard-today');
  perform cron.unschedule('askalert-dashboard-history');
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end $$;
drop function if exists public.admin_dashboard(date, date);
drop function if exists public.dashboard_refresh(text);
drop function if exists public.dashboard_count_days(date, date);
drop table if exists public.dashboard_runs;
drop table if exists public.dashboard_days;
drop index if exists public.requests_created_idx;
drop index if exists public.quotes_created_idx;
drop index if exists public.bookings_created_idx;
drop index if exists public.bookings_completed_idx;
drop index if exists public.profiles_created_idx;
drop index if exists public.payments_paid_at_idx;
drop index if exists public.refunds_created_idx;
drop index if exists public.whatsapp_identities_open_idx;
notify pgrst, 'reload schema';
