-- Down for 20261211000038_support_ids. The IDs already given to requests stay.
do $$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'admin_list_requests';
  execute replace(v_def, ' or exists (select 1 from public.vendor_leads vl where vl.request_id = o.id and vl.public_ref = upper(v_search))', '');
end $$;
drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre38(uuid) rename to get_booking_plan;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;
drop function if exists public.vendor_get_lead(uuid);
alter function public.vendor_get_lead_pre38(uuid) rename to vendor_get_lead;
grant execute on function public.vendor_get_lead(uuid) to authenticated, service_role;
drop trigger if exists set_support_id on public.requests;
drop trigger if exists set_support_id on public.vendor_leads;
drop function if exists public.set_support_id();
drop function if exists public.new_public_id(text);
drop index if exists public.vendor_leads_public_ref_uidx;
alter table public.vendor_leads drop column if exists public_ref;
