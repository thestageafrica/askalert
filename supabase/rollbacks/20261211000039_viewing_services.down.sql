-- Down for 20261211000039_viewing_services. Viewing bookings already made keep their rows; finish them first.
-- The published catalog keeps the Real estate category: roll it back from the admin catalog screen.
do $$
declare
  r record;
  v_new text;
begin
  for r in
    select pg_get_functiondef(p.oid) as def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosrc like '%booking_split_settings(%' and p.proname <> 'booking_split_settings'
  loop
    v_new := regexp_replace(r.def, 'public\.booking_split_settings\((row_to_json\(v_rates?\)::jsonb), [a-z_.]+\)', '\1', 'g');
    execute v_new;
  end loop;
end $$;
drop function if exists public.booking_split_settings(jsonb, uuid);
do $$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'booking_wa_apply';
  execute replace(v_def,
    'when ''mark_viewing_done'' then perform public.booking_vendor_mark_visit_done(p_booking_id, p_state_version); '
    || 'when ''confirm_viewing'' then perform public.booking_buyer_viewing_result(p_booking_id, p_state_version, ''viewed''); ', '');
end $$;

drop function if exists public.admin_list_fee_limits();
alter function public.admin_list_fee_limits_pre39() rename to admin_list_fee_limits;
grant execute on function public.admin_list_fee_limits() to authenticated;

drop function if exists public.admin_list_inspection_reviews();
alter function public.admin_list_inspection_reviews_pre39() rename to admin_list_inspection_reviews;
grant execute on function public.admin_list_inspection_reviews() to authenticated;

drop function if exists public.visit_case_recommendation(uuid);
alter function public.visit_case_recommendation_pre39(uuid) rename to visit_case_recommendation;
grant execute on function public.visit_case_recommendation(uuid) to service_role;

drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre39(uuid) rename to get_booking_plan;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

drop function if exists public.process_booking_timers();
alter function public.process_booking_timers_pre39() rename to process_booking_timers;
grant execute on function public.process_booking_timers() to service_role;

drop function if exists public.booking_vendor_mark_visit_done(uuid, integer);
alter function public.booking_vendor_mark_visit_done_pre39(uuid, integer) rename to booking_vendor_mark_visit_done;
grant execute on function public.booking_vendor_mark_visit_done(uuid, integer) to authenticated, service_role;

drop function if exists public.admin_set_viewing_rules(text, text, boolean, numeric, integer, text);
drop function if exists public.complete_silent_viewings();
drop function if exists public.booking_buyer_viewing_result(uuid, integer, text);
drop function if exists public.booking_complete_viewing(uuid, text, text);
drop function if exists public.viewing_notify(uuid, text, text, uuid);
drop trigger if exists zz_quote_vendor_tier on public.quotes;
drop function if exists public.quote_vendor_tier_check();
drop trigger if exists zz_booking_viewing_setup on public.bookings;
drop function if exists public.booking_viewing_setup();
drop function if exists public.viewing_rules_for_request(uuid);

create or replace function public.payout_review_required(p_booking_id uuid, p_vendor_profile_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  if not s.conditional_payout_release then
    return false;
  end if;
  if s.payout_review_mode = 'manual_all' then
    return true;
  end if;
  if s.payout_review_mode = 'manual_new_vendors' then
    return (select count(*) from public.bookings b
             where b.vendor_profile_id = p_vendor_profile_id and b.current_stage = 'done') < s.new_vendor_jobs;
  end if;
  return cardinality(public.inspection_flags(p_booking_id)) > 0;
end;
$$;

delete from public.visit_cases where reason = 'viewing_disputed';
alter table public.visit_cases drop constraint if exists visit_cases_reason_check;
alter table public.visit_cases add constraint visit_cases_reason_check
  check (reason in ('nobody_checked_in', 'vendor_absent', 'buyer_absent', 'code_missing'));
delete from public.notification_templates where event_key in
  ('viewing_confirm_buyer', 'viewing_done_vendor', 'viewing_review_buyer', 'viewing_disputed_vendor', 'viewing_disputed_buyer');
delete from public.catalog_service_rules where category_slug = 'real-estate';
alter table public.bookings drop column if exists visit_only, drop column if exists viewing_marked_at,
  drop column if exists viewing_share_pct, drop column if exists viewing_share_min_minor;
alter table public.catalog_service_rules drop column if exists visit_only, drop column if exists min_vendor_tier,
  drop column if exists insp_platform_share_pct, drop column if exists insp_platform_min_minor;
