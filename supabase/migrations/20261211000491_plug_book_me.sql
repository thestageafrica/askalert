-- Plug Track, part 11 (Prompt 163): "Book me on AskAlert". A vendor shares a link with their own customers; the request goes to that vendor only
-- and AskAlert's commission on that job can be lower. No Plug reward comes from it. Works only while `plug_enabled` is on.
-- Down: supabase/rollbacks/20261211000491_plug_book_me.down.sql

-- Starts at today's commission, so nothing changes until a super admin lowers it. Never raises a commission.
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label)
values ('plug_own_customer_commission', least(100, ceil(coalesce((select commission_pct from public.rate_settings where effective_from <= timezone('utc', now()) order by effective_from desc limit 1), 10)))::integer,
        0, 100, 'plug', 'percent', 'Commission when a vendor''s own customer books them by link')
on conflict (key) do nothing;

create table public.request_direct_vendors (
  request_id        uuid primary key references public.requests (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  -- The commission as it stood that day. Empty when AskAlert had already brought these two together: then the ordinary one applies.
  commission_pct    numeric(5,2) check (commission_pct between 0 and 100),
  -- The buyer asked for other vendors as well.
  opened_at         timestamptz,
  created_at        timestamptz not null default timezone('utc', now())
);
create index request_direct_vendors_vendor_idx on public.request_direct_vendors (vendor_profile_id);
alter table public.request_direct_vendors enable row level security;
revoke all on public.request_direct_vendors from public, anon, authenticated, service_role;
create policy request_direct_vendors_none on public.request_direct_vendors using (false) with check (false);

-- Whether this buyer can send this vendor a request. A block, a pause and a wrong link all look the same.
create function public.direct_vendor_open(p_buyer uuid, p_vendor uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.feature_on('plug_enabled') and exists (
    select 1 from public.vendor_profiles v where v.id = p_vendor and v.status = 'approved' and v.user_id is distinct from p_buyer
       and not public.user_vendor_blocked(p_buyer, v.id));
$$;

create function public.my_direct_vendor(p_vendor uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.direct_vendor_open(auth.uid(), p_vendor) then return jsonb_build_object('open', false); end if;
  return (select jsonb_build_object('open', true, 'name', public.mask_contact_text(coalesce(nullif(business_name, ''), display_name)), 'categories', to_jsonb(category_slugs))
            from public.vendor_profiles where id = p_vendor);
end;
$$;

-- The vendor's own link, for the card on their Plug page.
create function public.my_book_me()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return jsonb_build_object('vendor_id', (select id from public.vendor_profiles where user_id = auth.uid() and status = 'approved' and public.feature_on('plug_enabled')));
end;
$$;

create function public.request_set_direct_vendor(p_request uuid, p_vendor text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v_vendor uuid;
begin
  if coalesce(p_vendor, '') = '' then return; end if;
  if p_vendor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_vendor := p_vendor::uuid; end if;
  select * into r from public.requests where id = p_request;
  if v_vendor is null or r.buyer_user_id is null or not public.direct_vendor_open(r.buyer_user_id, v_vendor) or public.request_people_blocked(p_request, v_vendor)
     or not exists (select 1 from public.vendor_profiles where id = v_vendor and r.category_slug = any (category_slugs)) then
    raise exception 'vendor_not_open' using errcode = '22023';
  end if;
  insert into public.request_direct_vendors (request_id, vendor_profile_id, commission_pct)
  values (p_request, v_vendor, case when not exists (
      select 1 from public.vendor_leads l join public.requests q on q.id = l.request_id
       where l.vendor_profile_id = v_vendor and q.buyer_user_id = r.buyer_user_id
         and not exists (select 1 from public.request_direct_vendors d where d.request_id = q.id and d.vendor_profile_id = v_vendor))
    then public.usage_setting('plug_own_customer_commission', 100) end);
end;
$$;

create or replace function public.booking_split_settings(p_settings jsonb, p_booking_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select p_settings || coalesce(
    (select jsonb_strip_nulls(jsonb_build_object(
              'insp_fee_platform_share_pct', b.viewing_share_pct,
              'insp_fee_platform_min_minor', b.viewing_share_min_minor))
       from public.bookings b where b.id = p_booking_id and b.visit_only), '{}'::jsonb)
  || coalesce(
    (select jsonb_build_object('commission_pct', least(coalesce((p_settings ->> 'commission_pct')::numeric, 10), d.commission_pct))
       from public.bookings b join public.missions m on m.id = b.mission_id
       join public.request_direct_vendors d on d.request_id = m.request_id and d.vendor_profile_id = b.vendor_profile_id
      where b.id = p_booking_id and d.commission_pct is not null), '{}'::jsonb);
$$;

revoke all on function public.direct_vendor_open(uuid, uuid), public.request_set_direct_vendor(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.my_direct_vendor(uuid), public.my_book_me() from public, anon, service_role;
grant execute on function public.my_direct_vendor(uuid), public.my_book_me() to authenticated;

select public.migration_patch('491', 'public.request_create(text, uuid, uuid, uuid, jsonb, text)', array[
  -- The same request to another vendor is not a repeat.
  $a$    'items', v_items_sorted
  )::text);$a$,
  $a$    'items', v_items_sorted,
    'for', coalesce(v_payload->>'forVendor', '')
  )::text);$a$,
  $a$  perform public.request_schedule_timers(v_request_id, v_mission_id);
$a$,
  $a$  perform public.request_set_direct_vendor(v_request_id, v_payload->>'forVendor');
  perform public.request_schedule_timers(v_request_id, v_mission_id);
$a$]);

select public.migration_patch('491', 'public.request_run_matching(uuid)', array[
  $a$       and public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug)
$a$,
  $a$       and (public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug) or exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.vendor_profile_id = vp.id))
       and not exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.vendor_profile_id <> vp.id and d.opened_at is null)
$a$,
  $a$          where l.vendor_profile_id = vp.id
            and l.status = 'declined'
$a$,
  $a$          where l.vendor_profile_id = vp.id
            and not exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.vendor_profile_id = vp.id)
            and l.status = 'declined'
$a$,
  $a$  v_min_required := case when v_top >= 2 then least(3, v_top) else 2 end;
$a$,
  $a$  v_min_required := case when exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.opened_at is null) then 1 when v_top >= 2 then least(3, v_top) else 2 end;
$a$]);

-- "Get more quotes" and a new search after a cancelled booking open it to other vendors. Nothing else does.
select public.migration_patch('491', 'public.buyer_request_more_vendors(uuid)', array[
  $a$  v_res := public.request_run_matching(p_request_id);
$a$,
  $a$  update public.request_direct_vendors set opened_at = timezone('utc', now()) where request_id = p_request_id and opened_at is null;
  v_res := public.request_run_matching(p_request_id);
$a$]);
select public.migration_patch('491', 'public.buyer_reopen_after_close(uuid, boolean)', array[
  $a$    v_search := public.request_run_matching(v_req.id);
$a$,
  $a$    update public.request_direct_vendors set opened_at = timezone('utc', now()) where request_id = v_req.id and opened_at is null;
    v_search := public.request_run_matching(v_req.id);
$a$]);

notify pgrst, 'reload schema';
