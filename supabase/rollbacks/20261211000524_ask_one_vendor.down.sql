-- Down for 20261211000524_ask_one_vendor.sql. Requests already sent to one vendor stay as they are: a request still waiting is opened, so it is not
-- left with a vendor the old app cannot name. Nobody is written to. Which requests came from "Ask <vendor>" is lost.
do $$ begin
  perform cron.unschedule('askalert-direct-requests');
exception when others then null;
end $$;

select public.migration_patch('524 down', 'public.request_create(text, uuid, uuid, uuid, jsonb, text)', array[
  $a$    'for', coalesce(nullif(v_payload->>'askVendor', ''), v_payload->>'forVendor', '')$a$,
  $b$    'for', coalesce(v_payload->>'forVendor', '')$b$,
  $a$  perform public.request_set_ask_vendor(v_request_id, v_payload->>'askVendor');
  if coalesce(v_payload->>'askVendor', '') = '' then
    perform public.request_set_direct_vendor(v_request_id, v_payload->>'forVendor');
  end if;$a$,
  $b$  perform public.request_set_direct_vendor(v_request_id, v_payload->>'forVendor');$b$]);
select public.migration_patch('524 down', 'public.buyer_request_more_vendors(uuid)', array[
  $a$  v_res := public.request_run_matching(p_request_id);
  if exists (select 1 from public.request_direct_vendors where request_id = p_request_id) then
    delete from public.request_matches where id in (
      select rm.id from public.request_matches rm where rm.request_id = p_request_id and rm.status = 'selected' order by rm.rank
      offset greatest(0, public.request_vendor_cap(v_uid) - (select count(*) from public.request_matches c where c.request_id = p_request_id and c.status <> 'selected')::integer));
    v_res := v_res || jsonb_build_object('matched', (select count(*) from public.request_matches rm where rm.request_id = p_request_id and rm.status = 'selected'));
  end if;
$a$,
  $b$  v_res := public.request_run_matching(p_request_id);
$b$]);
select public.migration_patch('524 down', 'public.supply_hard_stops(uuid, uuid)', array[
  $a$    case when public.request_people_blocked(p_request, p_vendor) then 'blocked' end,
    case when exists (select 1 from public.request_direct_vendors d where d.request_id = p_request and d.opened_at is null and d.vendor_profile_id <> p_vendor) then 'buyer_chose_one' end,$a$,
  $b$    case when public.request_people_blocked(p_request, p_vendor) then 'blocked' end,$b$]);
select public.migration_patch('524 down', 'public.create_vendor_lead(uuid,uuid,text,jsonb,uuid,uuid,timestamp with time zone)', array[
  $a$  if p_request_id is not null and (public.request_people_blocked(p_request_id, p_vendor_profile_id)
     or exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.opened_at is null and d.vendor_profile_id <> p_vendor_profile_id)) then$a$,
  $b$  if p_request_id is not null and public.request_people_blocked(p_request_id, p_vendor_profile_id) then$b$]);
select public.migration_patch('524 down', 'public.admin_add_request_vendor(uuid,uuid,text)', array[
  $a$  if exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.opened_at is null and d.vendor_profile_id <> p_vendor_profile_id) then
    raise exception 'buyer_chose_one' using errcode = '22023';
  end if;
  if public.request_people_blocked(p_request_id, p_vendor_profile_id) then$a$,
  $b$  if public.request_people_blocked(p_request_id, p_vendor_profile_id) then$b$]);
select public.migration_patch('524 down', 'public.buyer_request_vendors(uuid)', array[
  $a$    || jsonb_build_object('lifecycle', r.lifecycle::text, 'direct', public.request_direct_state(r.id),$a$,
  $b$    || jsonb_build_object('lifecycle', r.lifecycle::text,$b$]);
select public.migration_patch('524 down', 'public.vendor_public_page(uuid, timestamp with time zone)', array[
  $a$    'can_ask', public.ask_vendor_open(auth.uid(), vp.id), 'offers', public.vendor_offers(vp.id), 'area_slugs', to_jsonb(vp.area_slugs), 'joined', vp.created_at,
    'services', (select$a$,
  $b$    'services', (select$b$]);

create or replace function public.buyer_saved_vendors()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public.vendor_card(s.vendor_profile_id) || jsonb_build_object('saved', true) order by s.created_at desc), '[]'::jsonb)
    from public.saved_vendors s join public.vendor_profiles vp on vp.id = s.vendor_profile_id
   where s.buyer_user_id = auth.uid() and vp.status::text = 'approved' and not public.user_vendor_blocked(auth.uid(), vp.id);
$$;

update public.request_direct_vendors set opened_at = timezone('utc', now()) where source = 'ask' and opened_at is null;
drop function if exists public.direct_request_prompts();
drop function if exists public.buyer_open_request(uuid);
drop function if exists public.request_direct_state(uuid);
drop function if exists public.request_set_ask_vendor(uuid, text);
drop function if exists public.my_ask_vendor(uuid);
drop function if exists public.vendor_offers(uuid);
drop function if exists public.ask_vendor_open(uuid, uuid);
drop index if exists public.request_direct_vendors_waiting_idx;
alter table public.request_direct_vendors drop column if exists source, drop column if exists prompted_at;
delete from public.price_changes where key = 'direct_request_prompt_hours';
delete from public.price_settings where key = 'direct_request_prompt_hours';

notify pgrst, 'reload schema';
