-- Takes migration 511 off. Recruiting tasks are deleted with their table. Leads that were sent stay.
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('511-down', p_sig, p_pairs);
$$;
select cron.unschedule('askalert-supply-demand');
select pg_temp.patch('public.admin_menu_counts()', array[
  $a$      '/plug', (select count(*) from public.plug_reviews r where r.status = 'OPEN'),
      '/supply', (select count(*) from public.recruit_tasks t where t.status = 'open' and t.owner is null));$a$,
  $b$      '/plug', (select count(*) from public.plug_reviews r where r.status = 'OPEN'));$b$]);
select pg_temp.patch('public.admin_catalog_health()', array[
  $a$  v_gate constant integer := public.usage_setting('readiness_gate_vendors', 15);$a$, $b$  v_gate constant integer := 15;$b$]);
drop trigger if exists zz_supply_rematch on public.vendor_profiles;
drop function if exists public.admin_act_recruit_task(uuid, text, text), public.admin_list_recruit_tasks(boolean), public.admin_demand_board(integer, text, text), public.supply_demand_run(),
  public.supply_rematch_vendor(uuid), public.supply_on_vendor_approved(), public.supply_send_lead(uuid, uuid, jsonb), public.supply_hard_stops(uuid, uuid), public.supply_offers_service(uuid, uuid),
  public.supply_waiting(), public.budget_band(bigint);
drop table if exists public.supply_rematches, public.recruit_tasks;
delete from public.price_changes where key in ('readiness_gate_vendors', 'recruit_task_wait_hours');
delete from public.price_settings where key in ('readiness_gate_vendors', 'recruit_task_wait_hours');
delete from public.feature_switches where key in ('recruit_tasks_enabled', 'demand_rematch_enabled');
notify pgrst, 'reload schema';
