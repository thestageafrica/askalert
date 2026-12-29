-- Down for 20261211000491_plug_book_me.sql. A request that went to one vendor only becomes an ordinary one; a booking not yet paid gets the ordinary commission.
select public.migration_patch('491 down', 'public.buyer_reopen_after_close(uuid, boolean)', array[
  $a$    update public.request_direct_vendors set opened_at = timezone('utc', now()) where request_id = v_req.id and opened_at is null;
    v_search := public.request_run_matching(v_req.id);
$a$,
  $a$    v_search := public.request_run_matching(v_req.id);
$a$]);
select public.migration_patch('491 down', 'public.buyer_request_more_vendors(uuid)', array[
  $a$  update public.request_direct_vendors set opened_at = timezone('utc', now()) where request_id = p_request_id and opened_at is null;
  v_res := public.request_run_matching(p_request_id);
$a$,
  $a$  v_res := public.request_run_matching(p_request_id);
$a$]);
select public.migration_patch('491 down', 'public.request_run_matching(uuid)', array[
  $a$  v_min_required := case when exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.opened_at is null) then 1 when v_top >= 2 then least(3, v_top) else 2 end;
$a$,
  $a$  v_min_required := case when v_top >= 2 then least(3, v_top) else 2 end;
$a$,
  $a$          where l.vendor_profile_id = vp.id
            and not exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.vendor_profile_id = vp.id)
            and l.status = 'declined'
$a$,
  $a$          where l.vendor_profile_id = vp.id
            and l.status = 'declined'
$a$,
  $a$       and (public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug) or exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.vendor_profile_id = vp.id))
       and not exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.vendor_profile_id <> vp.id and d.opened_at is null)
$a$,
  $a$       and public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug)
$a$]);
select public.migration_patch('491 down', 'public.request_create(text, uuid, uuid, uuid, jsonb, text)', array[
  $a$  perform public.request_set_direct_vendor(v_request_id, v_payload->>'forVendor');
  perform public.request_schedule_timers(v_request_id, v_mission_id);
$a$,
  $a$  perform public.request_schedule_timers(v_request_id, v_mission_id);
$a$,
  $a$    'items', v_items_sorted,
    'for', coalesce(v_payload->>'forVendor', '')
  )::text);$a$,
  $a$    'items', v_items_sorted
  )::text);$a$]);
create or replace function public.booking_split_settings(p_settings jsonb, p_booking_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select p_settings || coalesce(
    (select jsonb_strip_nulls(jsonb_build_object(
              'insp_fee_platform_share_pct', b.viewing_share_pct,
              'insp_fee_platform_min_minor', b.viewing_share_min_minor))
       from public.bookings b where b.id = p_booking_id and b.visit_only), '{}'::jsonb);
$$;
drop function public.my_book_me();
drop function public.my_direct_vendor(uuid);
drop function public.request_set_direct_vendor(uuid, text);
drop function public.direct_vendor_open(uuid, uuid);
drop table public.request_direct_vendors;
delete from public.price_settings where key = 'plug_own_customer_commission';
notify pgrst, 'reload schema';
