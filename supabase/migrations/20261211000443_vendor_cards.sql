-- One vendor card, used wherever a buyer meets a vendor, and what the request page needs to say where things stand. Only buyers call
-- these: a vendor never learns who else was asked, who answered or at what price, and nothing here reads the buyer's budget.
-- Down: supabase/rollbacks/20261211000443_vendor_cards.down.sql

-- Vendors a buyer is weighing up for one request. The vendor is never told.
create table public.buyer_shortlist (
  request_id uuid not null references public.requests (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  buyer_user_id uuid not null,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (request_id, vendor_profile_id)
);
alter table public.buyer_shortlist enable row level security;
revoke all on public.buyer_shortlist from anon, authenticated;
grant select on public.buyer_shortlist to authenticated;
grant select, insert, update, delete on public.buyer_shortlist to service_role;
create policy buyer_shortlist_own on public.buyer_shortlist for select to authenticated using (buyer_user_id = auth.uid());
create policy buyer_shortlist_service on public.buyer_shortlist to service_role using (true) with check (true);

-- Has either of these two people blocked the other?
create function public.user_vendor_blocked(p_user uuid, p_vendor uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_blocks b join public.vendor_profiles vp on vp.id = p_vendor
    where b.lifted_at is null and ((b.blocker_key = 'u:' || p_user::text and b.blocked_key in ('v:' || vp.id::text, 'u:' || vp.user_id::text))
       or (b.blocked_key = 'u:' || p_user::text and b.blocker_key in ('v:' || vp.id::text, 'u:' || vp.user_id::text))));
$$;
revoke all on function public.user_vendor_blocked(uuid, uuid) from public, anon, authenticated;

-- Open now or later today in Lagos, and not a day off.
create function public.vendor_open_today(p_hours jsonb, p_days_off date[])
returns boolean language sql stable set search_path = public as $$
  select not (timezone('Africa/Lagos', now())::date = any (coalesce(p_days_off, '{}'))) and exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(p_hours) = 'array' then p_hours else '[]'::jsonb end) d
     where d ->> 'day' = lower(to_char(timezone('Africa/Lagos', now()), 'dy')) and d ->> 'open' = 'true'
       and coalesce(d ->> 'end', '23:59') > to_char(timezone('Africa/Lagos', now()), 'HH24:MI'));
$$;
revoke all on function public.vendor_open_today(jsonb, date[]) from public, anon, authenticated;

create function public.vendor_card(p_vendor uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('vendor_id', vp.id, 'name', public.mask_contact_text(coalesce(nullif(vp.business_name, ''), vp.display_name)),
      -- Only the photo the vendor chose for buyers and staff approved. Never a face check or sign-up picture.
      'avatar_url', (select a.approved_url from public.profile_avatars a where a.user_id::text = vp.user_id::text and a.mode = 'vendor' and a.status::text = 'approved' order by a.updated_at desc limit 1),
      'checked', jsonb_build_object('identity', 'id' = any (vp.verification_tiers::text[]), 'business', 'business' = any (vp.verification_tiers::text[])),
      'rating', public.vendor_rating(vp.id),
      'jobs_done', (select count(*)::int from public.bookings b where b.vendor_profile_id = vp.id and b.status = 'completed'),
      'areas', (select coalesce(jsonb_agg(a.name order by a.sort_order, a.name), '[]'::jsonb) from (select a.name, a.sort_order from public.areas a where a.slug = any (vp.area_slugs) order by a.sort_order, a.name limit 4) a),
      'reply_minutes', (select case when count(*) >= public.usage_setting('reply_time_min_count', 3) then percentile_cont(0.5) within group (order by t.mins)::int end from (
          select greatest(1, extract(epoch from (min(q.created_at) - min(l.created_at))) / 60) as mins from public.vendor_leads l join public.quotes q on q.request_id = l.request_id and q.vendor_profile_id = l.vendor_profile_id
           where l.vendor_profile_id = vp.id and q.created_at >= l.created_at group by l.request_id order by max(l.created_at) desc limit 20) t),
      'open_today', public.vendor_open_today(vp.weekly_hours, vp.blackout_dates),
      'pitch', nullif(left(public.mask_contact_text(btrim(coalesce(vp.business_description, ''))), 160), ''),
      'work_photos', (select count(*)::int from public.vendor_portfolio i where i.vendor_profile_id = vp.id and public.portfolio_public(i)),
      'work_cover', (select coalesce(i.thumb_path, i.storage_path) from public.vendor_portfolio i where i.vendor_profile_id = vp.id and public.portfolio_public(i) order by i.is_cover desc, i.position, i.created_at limit 1))
    from public.vendor_profiles vp where vp.id = p_vendor;
$$;
revoke all on function public.vendor_card(uuid) from public, anon, authenticated;

-- Everything the request page shows about vendors: how many were asked and answered, and one card for each quote.
create function public.buyer_request_vendors(p_request_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.requests;
begin
  if auth.uid() is null or not public.buyer_owns_request(p_request_id, auth.uid()) then raise exception 'not_authorised' using errcode = '42501'; end if;
  select * into r from public.requests where id = p_request_id;
  return (select jsonb_build_object('asked', count(*) filter (where l.status <> 'pending_send'), 'answered', count(*) filter (where l.status in ('quoted', 'declined', 'questioned')),
      'declined', count(*) filter (where l.status = 'declined')) from public.vendor_leads l where l.request_id = r.id)
    || jsonb_build_object('lifecycle', r.lifecycle::text,
      'withdrew', (select count(distinct q.vendor_profile_id)::int from public.quotes q where q.request_id = r.id and q.status = 'withdrawn' and q.withdrawn_reason is null),
      'cards', coalesce((select jsonb_agg(public.vendor_card(v.id) || jsonb_build_object(
            'in_area', public.vendor_covers_request_area(vp.area_slugs, r.area_slug),
            'area_name', (select a.name from public.areas a where a.slug = r.area_slug),
            'saved', exists (select 1 from public.saved_vendors s where s.buyer_user_id = auth.uid() and s.vendor_profile_id = v.id),
            'shortlisted', exists (select 1 from public.buyer_shortlist s where s.request_id = r.id and s.vendor_profile_id = v.id)))
          from (select distinct q.vendor_profile_id as id from public.quotes q where q.request_id = r.id and q.status in ('sent', 'viewed', 'countered', 'accepted')) v
          join public.vendor_profiles vp on vp.id = v.id), '[]'::jsonb));
end;
$$;
revoke all on function public.buyer_request_vendors(uuid) from public, anon;
grant execute on function public.buyer_request_vendors(uuid) to authenticated;

-- The vendor's page for a signed-in buyer. A vendor sees their own with the same content.
create function public.vendor_public_page(p_vendor uuid, p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare vp public.vendor_profiles;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into vp from public.vendor_profiles where id = p_vendor;
  if vp.id is null or public.user_vendor_blocked(auth.uid(), vp.id) or (vp.status::text <> 'approved' and vp.user_id::text <> auth.uid()::text) then
    raise exception 'vendor_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('card', public.vendor_card(vp.id) || jsonb_build_object('saved', exists (select 1 from public.saved_vendors s where s.buyer_user_id = auth.uid() and s.vendor_profile_id = vp.id)),
    'about', public.mask_contact_text(coalesce(vp.business_description, '')),
    'services', (select coalesce(jsonb_agg(c), '[]'::jsonb) from unnest(vp.category_slugs) c),
    'reviews', public.vendor_reviews_json(vp.id, 10, p_before));
end;
$$;
revoke all on function public.vendor_public_page(uuid, timestamptz) from public, anon;
grant execute on function public.vendor_public_page(uuid, timestamptz) to authenticated;

create function public.vendor_my_card()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_id uuid := (select id from public.vendor_profiles where user_id::text = auth.uid()::text limit 1);
begin
  if v_id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  return public.vendor_public_page(v_id);
end;
$$;
revoke all on function public.vendor_my_card() from public, anon;
grant execute on function public.vendor_my_card() to authenticated;

create function public.buyer_save_vendor(p_vendor uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not coalesce(p_on, false) then
    delete from public.saved_vendors where buyer_user_id = auth.uid() and vendor_profile_id = p_vendor;
  elsif exists (select 1 from public.vendor_profiles vp where vp.id = p_vendor and vp.status::text = 'approved') and not public.user_vendor_blocked(auth.uid(), p_vendor) then
    insert into public.saved_vendors (buyer_user_id, vendor_profile_id) values (auth.uid(), p_vendor) on conflict do nothing;
  else
    raise exception 'vendor_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true, 'saved', coalesce(p_on, false));
end;
$$;
revoke all on function public.buyer_save_vendor(uuid, boolean) from public, anon;
grant execute on function public.buyer_save_vendor(uuid, boolean) to authenticated;

create function public.buyer_saved_vendors()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public.vendor_card(s.vendor_profile_id) || jsonb_build_object('saved', true) order by s.created_at desc), '[]'::jsonb)
    from public.saved_vendors s join public.vendor_profiles vp on vp.id = s.vendor_profile_id
   where s.buyer_user_id = auth.uid() and vp.status::text = 'approved' and not public.user_vendor_blocked(auth.uid(), vp.id);
$$;
revoke all on function public.buyer_saved_vendors() from public, anon;
grant execute on function public.buyer_saved_vendors() to authenticated;

create function public.buyer_shortlist_vendor(p_request_id uuid, p_vendor uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.buyer_owns_request(p_request_id, auth.uid()) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not coalesce(p_on, false) then
    delete from public.buyer_shortlist where request_id = p_request_id and vendor_profile_id = p_vendor;
  elsif exists (select 1 from public.quotes q where q.request_id = p_request_id and q.vendor_profile_id = p_vendor) then
    insert into public.buyer_shortlist (request_id, vendor_profile_id, buyer_user_id) values (p_request_id, p_vendor, auth.uid()) on conflict do nothing;
  else
    raise exception 'vendor_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true, 'shortlisted', coalesce(p_on, false));
end;
$$;
revoke all on function public.buyer_shortlist_vendor(uuid, uuid, boolean) from public, anon;
grant execute on function public.buyer_shortlist_vendor(uuid, uuid, boolean) to authenticated;
