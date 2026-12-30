-- "Ask <vendor>": a buyer starts a request with one vendor already chosen, from Saved vendors or the vendor's page. The request goes to that
-- vendor only until the buyer opens it ("Send to more vendors"). Migration 491 has the same for a vendor's own link, but only while Plug Track
-- is on, and it can lower the commission. This path needs no switch, and always leaves commission_pct empty: the ordinary commission applies.
-- Down: supabase/rollbacks/20261211000524_ask_one_vendor.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads)
values ('direct_request_prompt_hours', 12, 1, 72, 'leads', 'hours', 'Hours before a buyer is asked to send a one-vendor request to more vendors', false)
on conflict (key) do nothing;

alter table public.request_direct_vendors
  add column source text not null default 'link' check (source in ('link', 'ask')),
  -- When the buyer was told, once, that the vendor has not replied; also set when there is nothing left to tell.
  add column prompted_at timestamptz;
create index request_direct_vendors_waiting_idx on public.request_direct_vendors (created_at) where opened_at is null and prompted_at is null;

-- May this buyer ask this vendor? A block, a pause and an unknown vendor all look the same.
create function public.ask_vendor_open(p_buyer uuid, p_vendor uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.vendor_profiles v where v.id = p_vendor and v.status = 'approved' and cardinality(v.category_slugs) > 0
    and v.user_id is distinct from p_buyer and not public.user_vendor_blocked(p_buyer, v.id));
$$;

-- What a vendor offers: {category: [service, …]}. A category with no list is null: the vendor is taken to do all of it, as in migration 511.
create function public.vendor_offers(p_vendor uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(c.slug, case when jsonb_typeof(l.list) = 'array' and jsonb_array_length(l.list) > 0 then l.list end), '{}'::jsonb)
    from public.vendor_profiles v, unnest(v.category_slugs) c(slug), lateral (select v.onboarding_data -> 'serviceSlugsByCategory' -> c.slug as list) l
   where v.id = p_vendor;
$$;

create function public.my_ask_vendor(p_vendor uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.ask_vendor_open(auth.uid(), p_vendor) then return jsonb_build_object('open', false); end if;
  return (select jsonb_build_object('open', true, 'name', public.mask_contact_text(coalesce(nullif(business_name, ''), display_name)),
                 'categories', to_jsonb(category_slugs), 'offers', public.vendor_offers(id), 'areas', to_jsonb(area_slugs))
            from public.vendor_profiles where id = p_vendor);
end;
$$;

create function public.request_set_ask_vendor(p_request uuid, p_vendor text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v public.vendor_profiles; v_list jsonb;
begin
  if coalesce(p_vendor, '') = '' then return; end if;
  if p_vendor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then select * into v from public.vendor_profiles where id = p_vendor::uuid; end if;
  select * into r from public.requests where id = p_request;
  if v.id is null or r.buyer_user_id is null or not public.ask_vendor_open(r.buyer_user_id, v.id) or cardinality(public.supply_hard_stops(v.id, p_request)) > 0 then
    raise exception 'vendor_not_open' using errcode = '22023';
  end if;
  v_list := public.vendor_offers(v.id) -> r.category_slug;
  if not r.category_slug = any (v.category_slugs) or (jsonb_typeof(v_list) = 'array'
     and exists (select 1 from public.request_items i where i.request_id = p_request and not v_list ? i.service_slug)) then
    raise exception 'vendor_other_service' using errcode = '22023';
  end if;
  if not public.vendor_covers_request_area(v.area_slugs, r.area_slug) then raise exception 'vendor_other_area' using errcode = '22023'; end if;
  insert into public.request_direct_vendors (request_id, vendor_profile_id, commission_pct, source) values (p_request, v.id, null, 'ask');
end;
$$;

-- Where a one-vendor request stands, for its buyer. Null when the request went to the market from the start.
create function public.request_direct_state(p_request uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('vendor_id', d.vendor_profile_id, 'name', public.mask_contact_text(coalesce(nullif(v.business_name, ''), v.display_name)), 'asked_at', d.created_at, 'opened_at', d.opened_at,
      'state', case
        when exists (select 1 from public.quotes q where q.request_id = d.request_id and q.vendor_profile_id = d.vendor_profile_id and q.status <> 'draft') then 'answered'
        when l.status = 'declined' then 'declined'
        when l.status in ('quoted', 'questioned') then 'answered'
        when d.created_at <= timezone('utc', now()) - make_interval(hours => public.usage_setting('direct_request_prompt_hours', 12)::integer) then 'late'
        else 'waiting' end)
    from public.request_direct_vendors d join public.vendor_profiles v on v.id = d.vendor_profile_id
    left join lateral (select x.status::text as status from public.vendor_leads x where x.request_id = d.request_id and x.vendor_profile_id = d.vendor_profile_id order by x.created_at desc limit 1) l on true
   where d.request_id = p_request;
$$;

-- "Send to more vendors". The same search as "Get more quotes": it takes no request from the allowance and no payment, and the first vendor stays.
create function public.buyer_open_request(p_request uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.request_direct_vendors; v_before text; v_res jsonb; v_matched integer;
begin
  if auth.uid() is null or not public.buyer_owns_request(p_request, auth.uid()) then raise exception 'not_authorised' using errcode = '42501'; end if;
  select lifecycle::text into v_before from public.requests where id = p_request for update;
  select * into d from public.request_direct_vendors where request_id = p_request for update;
  if d.request_id is null then raise exception 'not_one_vendor' using errcode = '22023'; end if;
  if d.opened_at is not null then return jsonb_build_object('ok', true, 'already', true, 'matched', 0, 'opened_at', d.opened_at); end if;
  v_res := public.buyer_request_more_vendors(p_request);
  v_matched := (v_res ->> 'matched')::integer;
  if v_matched > 0 then
    update public.requests set lifecycle = 'OUTREACH' where id = p_request and lifecycle in ('MATCHING', 'NEEDS_ADMIN');
    -- The second round of vendors counts its wait from now.
    update public.missions set state_entered_at = timezone('utc', now()) where request_id = p_request and status in ('SEARCHING', 'OUTREACH');
  else
    -- Nobody else fits: the first vendor's quote must not drop out of sight.
    update public.requests set lifecycle = v_before::public.request_lifecycle where id = p_request and lifecycle::text <> v_before;
  end if;
  return jsonb_build_object('ok', true, 'already', false, 'matched', v_matched, 'opened_at', (select opened_at from public.request_direct_vendors where request_id = p_request));
end;
$$;

-- One notice for a buyer whose chosen vendor said no or has not replied in time. Reads only the requests still waiting, by their own index.
create function public.direct_request_prompts()
returns integer language plpgsql security definer set search_path = public as $$
declare w record; v_state text; v_open boolean; v_n integer := 0;
begin
  for w in select d.request_id, d.vendor_profile_id, r.buyer_user_id, r.lifecycle::text as lifecycle
             from public.request_direct_vendors d join public.requests r on r.id = d.request_id
            where d.opened_at is null and d.prompted_at is null order by d.created_at limit 200 for update of d skip locked loop
    v_state := public.request_direct_state(w.request_id) ->> 'state';
    v_open := w.lifecycle not in ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED', 'EXPIRED');
    if v_open and v_state = 'waiting' then continue; end if;
    if v_open and v_state in ('late', 'declined') and w.buyer_user_id is not null then
      insert into public.notifications (user_id, event_type, title, body, url, data, mode, dedupe_key)
      select w.buyer_user_id::text, 'direct_request_waiting',
             case when v_state = 'declined' then n.name || ' cannot take this one' else n.name || ' has not replied yet' end,
             'Send it to more vendors?', '/app/requests/detail/?id=' || w.request_id::text, jsonb_build_object('request_id', w.request_id, 'mode', 'buyer'), 'buyer', 'direct_waiting:' || w.request_id::text
        from (select left(public.request_direct_state(w.request_id) ->> 'name', 60) as name) n
      on conflict do nothing;
      v_n := v_n + 1;
    end if;
    update public.request_direct_vendors set prompted_at = timezone('utc', now()) where request_id = w.request_id;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.ask_vendor_open(uuid, uuid), public.vendor_offers(uuid), public.request_set_ask_vendor(uuid, text), public.request_direct_state(uuid), public.direct_request_prompts()
  from public, anon, authenticated, service_role;
revoke all on function public.my_ask_vendor(uuid), public.buyer_open_request(uuid) from public, anon, service_role;
grant execute on function public.my_ask_vendor(uuid), public.buyer_open_request(uuid) to authenticated;

select public.migration_patch('524', 'public.request_create(text, uuid, uuid, uuid, jsonb, text)', array[
  $a$    'for', coalesce(v_payload->>'forVendor', '')$a$,
  $b$    'for', coalesce(nullif(v_payload->>'askVendor', ''), v_payload->>'forVendor', '')$b$,
  $a$  perform public.request_set_direct_vendor(v_request_id, v_payload->>'forVendor');$a$,
  $b$  perform public.request_set_ask_vendor(v_request_id, v_payload->>'askVendor');
  if coalesce(v_payload->>'askVendor', '') = '' then
    perform public.request_set_direct_vendor(v_request_id, v_payload->>'forVendor');
  end if;$b$]);

-- Opened, the first vendor counts among those the plan allows for one request.
select public.migration_patch('524', 'public.buyer_request_more_vendors(uuid)', array[
  $a$  v_res := public.request_run_matching(p_request_id);
$a$,
  $b$  v_res := public.request_run_matching(p_request_id);
  if exists (select 1 from public.request_direct_vendors where request_id = p_request_id) then
    delete from public.request_matches where id in (
      select rm.id from public.request_matches rm where rm.request_id = p_request_id and rm.status = 'selected' order by rm.rank
      offset greatest(0, public.request_vendor_cap(v_uid) - (select count(*) from public.request_matches c where c.request_id = p_request_id and c.status <> 'selected')::integer));
    v_res := v_res || jsonb_build_object('matched', (select count(*) from public.request_matches rm where rm.request_id = p_request_id and rm.status = 'selected'));
  end if;
$b$]);

-- Until it is opened no other vendor gets it, by any path, staff included.
select public.migration_patch('524', 'public.supply_hard_stops(uuid, uuid)', array[
  $a$    case when public.request_people_blocked(p_request, p_vendor) then 'blocked' end,$a$,
  $b$    case when public.request_people_blocked(p_request, p_vendor) then 'blocked' end,
    case when exists (select 1 from public.request_direct_vendors d where d.request_id = p_request and d.opened_at is null and d.vendor_profile_id <> p_vendor) then 'buyer_chose_one' end,$b$]);
select public.migration_patch('524', 'public.create_vendor_lead(uuid,uuid,text,jsonb,uuid,uuid,timestamp with time zone)', array[
  $a$  if p_request_id is not null and public.request_people_blocked(p_request_id, p_vendor_profile_id) then$a$,
  $b$  if p_request_id is not null and (public.request_people_blocked(p_request_id, p_vendor_profile_id)
     or exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.opened_at is null and d.vendor_profile_id <> p_vendor_profile_id)) then$b$]);
select public.migration_patch('524', 'public.admin_add_request_vendor(uuid,uuid,text)', array[
  $a$  if public.request_people_blocked(p_request_id, p_vendor_profile_id) then$a$,
  $b$  if exists (select 1 from public.request_direct_vendors d where d.request_id = p_request_id and d.opened_at is null and d.vendor_profile_id <> p_vendor_profile_id) then
    raise exception 'buyer_chose_one' using errcode = '22023';
  end if;
  if public.request_people_blocked(p_request_id, p_vendor_profile_id) then$b$]);

select public.migration_patch('524', 'public.buyer_request_vendors(uuid)', array[
  $a$    || jsonb_build_object('lifecycle', r.lifecycle::text,$a$,
  $b$    || jsonb_build_object('lifecycle', r.lifecycle::text, 'direct', public.request_direct_state(r.id),$b$]);

select public.migration_patch('524', 'public.vendor_public_page(uuid, timestamp with time zone)', array[
  $a$    'services', (select$a$,
  $b$    'can_ask', public.ask_vendor_open(auth.uid(), vp.id), 'offers', public.vendor_offers(vp.id), 'area_slugs', to_jsonb(vp.area_slugs), 'joined', vp.created_at,
    'services', (select$b$]);

-- A saved vendor who is paused stays on the list, and cannot be asked. The 100 saved last are read, so a long list stays cheap.
create or replace function public.buyer_saved_vendors()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public.vendor_card(s.vendor_profile_id) || jsonb_build_object('saved', true, 'saved_at', s.created_at, 'can_ask', public.ask_vendor_open(auth.uid(), s.vendor_profile_id),
           'offers', public.vendor_offers(s.vendor_profile_id), 'area_slugs', to_jsonb(s.area_slugs)) order by s.created_at desc), '[]'::jsonb)
    from (select x.vendor_profile_id, x.created_at, vp.area_slugs from public.saved_vendors x join public.vendor_profiles vp on vp.id = x.vendor_profile_id
           where x.buyer_user_id = auth.uid() and vp.status::text in ('approved', 'suspended', 'pending_review', 'needs_info') and not public.user_vendor_blocked(auth.uid(), vp.id)
           order by x.created_at desc limit 100) s;
$$;

do $$ begin
  perform cron.schedule('askalert-direct-requests', '*/10 * * * *', $job$select public.direct_request_prompts();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
