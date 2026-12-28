-- Down for 20261211000374.
do $do$ begin
  perform cron.unschedule(jobname) from cron.job where jobname = 'askalert-plan-reminders';
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end $do$;
drop trigger if exists payments_queue_plan_receipt on public.payments;
drop function if exists public.plan_queue_receipt();
drop function if exists public.plan_claim_emails(integer);
drop function if exists public.plan_finish_email(uuid, text);
drop function if exists public.plan_run_reminders(timestamptz, integer);
drop function if exists public.plan_tell_whatsapp(uuid, text, text, text, text, text, boolean);
drop function if exists public.plan_tell(uuid, text, text, text, text, text, boolean);
drop function if exists public.plan_is_night(timestamptz);
drop table if exists public.plan_notices;
drop function if exists public.notification_group_for(text);
alter function public.notification_group_for_pre374(text) rename to notification_group_for;
delete from public.push_event_allowlist where event_type = 'plan.notice';
delete from public.notifications where event_type = 'plan.notice';
delete from public.notification_templates where event_key = 'plan.notice';
delete from public.whatsapp_templates where name in ('askalert_plan_ending', 'askalert_plan_ended') and status = 'draft';
create or replace function public.my_extra_lead_price()
returns integer language plpgsql stable security definer set search_path = public as $$
declare v_vendor uuid; v_price integer;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select id into v_vendor from public.vendor_profiles where user_id = auth.uid();
  if v_vendor is null then
    return null;
  end if;
  -- With lead pricing off, the only cost beyond the allowance is the alert itself.
  if not public.feature_on('lead_pricing') then
    return public.entitlement_credit_cost('whatsapp_lead_alert');
  end if;
  -- The dearest group the vendor works in, so the count is never too hopeful.
  select max(public.price_of('lead_' || public.lead_price_group(c.slug))) into v_price
    from public.vendor_services vs
    join public.services s on s.id = vs.service_id
    join public.categories c on c.id = s.category_id
   where vs.vendor_profile_id = v_vendor and vs.status <> 'archived';
  return coalesce(v_price, public.price_of('lead_home_trades'));
end;
$$;
revoke all on function public.my_extra_lead_price() from public, anon;
grant execute on function public.my_extra_lead_price() to authenticated, service_role;
drop function if exists public.vendor_extra_lead_price(uuid);
notify pgrst, 'reload schema';
