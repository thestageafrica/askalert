-- Prompt D, Part 3: Google Places, off. Three uses, each with its own switch and its own monthly cap, which starts at 0.
-- The only thing from Google that is ever stored is the place id. Requests are counted before they are made.

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('512', p_sig, p_pairs);
$$;

insert into public.feature_switches (key, enabled) values ('places_autocomplete_enabled', false), ('places_check_enabled', false), ('places_research_enabled', false) on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, unit, grp, label) values
  ('places_autocomplete_cap', 0, 0, 1000000, 'count', 'places', 'Find my business: requests a month'),
  ('places_check_cap', 0, 0, 1000000, 'count', 'places', 'Listing check: requests a month'),
  ('places_search_cap', 0, 0, 1000000, 'count', 'places', 'Staff search: requests a month'),
  ('places_contact_cap', 0, 0, 1000000, 'count', 'places', 'Show contact: requests a month'),
  ('places_staff_day_cap', 30, 0, 10000, 'count', 'places', 'Requests one staff member can make a day'),
  ('places_person_day_cap', 60, 0, 10000, 'count', 'places', 'Requests one vendor can make a day'),
  ('places_autocomplete_cost', 0, 0, 100000000, 'naira', 'places', 'Find my business: price of 1,000 requests (from Google’s price page)'),
  ('places_check_cost', 0, 0, 100000000, 'naira', 'places', 'Listing check: price of 1,000 requests'),
  ('places_search_cost', 0, 0, 100000000, 'naira', 'places', 'Staff search: price of 1,000 requests'),
  ('places_contact_cost', 0, 0, 100000000, 'naira', 'places', 'Show contact: price of 1,000 requests')
on conflict (key) do nothing;

/** How many requests on each day, for each kind Google bills apart. No search text, no place and no answer. */
create table public.places_usage (
  day date not null,
  sku text not null check (sku in ('autocomplete', 'id_only', 'check', 'search', 'contact')),
  requests integer not null default 0 check (requests >= 0),
  est_cost_minor bigint not null default 0 check (est_cost_minor >= 0),
  primary key (day, sku)
);
create table public.places_person_usage (
  day date not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  requests integer not null default 0 check (requests >= 0),
  primary key (day, user_id)
);
/** The listing a vendor picked as their own. The id only. */
create table public.vendor_places (
  user_id uuid primary key references auth.users (id) on delete cascade,
  place_id text not null check (place_id ~ '^[A-Za-z0-9_-]{10,255}$'),
  picked_at timestamptz not null default timezone('utc', now())
);
alter table public.places_usage enable row level security;
alter table public.places_person_usage enable row level security;
alter table public.vendor_places enable row level security;
create policy places_usage_staff on public.places_usage for select to authenticated using (public.is_admin());
create policy places_person_usage_service on public.places_person_usage for all to service_role using (true) with check (true);
create policy vendor_places_service on public.vendor_places for all to service_role using (true) with check (true);
revoke all on public.places_usage, public.places_person_usage, public.vendor_places from public, anon, authenticated;

alter table public.prospects add column place_outcome text check (place_outcome in ('not_called', 'no_answer', 'interested', 'not_interested', 'wrong_number', 'closed'));

/** May the signed-in person use this? Asked under their own sign-in, before anything is counted. */
create function public.places_may(p_kind text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_kind = 'autocomplete' then return true; end if;
  if p_kind not in ('check', 'search', 'contact') then raise exception 'invalid_kind' using errcode = '22023'; end if;
  return public.has_admin_role(array['admin_super', 'admin_operations']);
end;
$$;

/** Counts one request and says whether it may be made. It is counted first, so the cap holds even when Google fails. Server only. */
create function public.places_reserve(p_sku text, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_day date := (timezone('Africa/Lagos', now()))::date; v_used integer; v_cap integer; v_mine integer; v_switch text; v_name text;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  v_switch := case when p_sku in ('autocomplete', 'id_only') then 'places_autocomplete_enabled' when p_sku = 'check' then 'places_check_enabled' when p_sku in ('search', 'contact') then 'places_research_enabled' end;
  if v_switch is null or p_user is null then raise exception 'invalid_kind' using errcode = '22023'; end if;
  if not public.feature_on(v_switch) then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  perform pg_advisory_xact_lock(hashtext('places:' || p_sku));
  if p_sku <> 'id_only' then
    v_cap := public.usage_setting('places_' || p_sku || '_cap', 0);
    select coalesce(sum(requests), 0) into v_used from public.places_usage where sku = p_sku and day >= date_trunc('month', v_day)::date;
    if v_used >= v_cap then return jsonb_build_object('ok', false, 'reason', 'cap'); end if;
    insert into public.places_person_usage (day, user_id, requests) values (v_day, p_user, 1)
    on conflict (day, user_id) do update set requests = public.places_person_usage.requests + 1
      where public.places_person_usage.requests < public.usage_setting(case when p_sku = 'autocomplete' then 'places_person_day_cap' else 'places_staff_day_cap' end, 30)
    returning requests into v_mine;
    if v_mine is null or public.usage_setting(case when p_sku = 'autocomplete' then 'places_person_day_cap' else 'places_staff_day_cap' end, 30) = 0 then
      return jsonb_build_object('ok', false, 'reason', 'person_cap');
    end if;
  end if;
  insert into public.places_usage (day, sku, requests, est_cost_minor) values (v_day, p_sku, 1, 0) on conflict (day, sku) do update set requests = public.places_usage.requests + 1;
  if p_sku <> 'id_only' then
    -- The price is for 1,000 requests, so the day's cost is worked out from the day's count, not added up from rounded parts.
    update public.places_usage set est_cost_minor = round(requests::numeric * public.usage_setting('places_' || p_sku || '_cost', 0) / 1000) where day = v_day and sku = p_sku;
    if v_used + 1 >= ceil(v_cap * 0.8) then
      v_name := case p_sku when 'autocomplete' then 'Find my business' when 'check' then 'Listing check' when 'search' then 'Staff search' else 'Show contact' end;
      perform public.notify_admins('system', 'Google Places is at 80% of its cap', v_name || ' has used 80% of this month’s requests. It stops at the cap.', null, null, '/health/?tab=places',
        'places80:' || p_sku || ':' || to_char(v_day, 'YYYY-MM'), 'all', 'warn');
    end if;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.places_vendor_pick(p_user uuid, p_place text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  insert into public.vendor_places (user_id, place_id) values (p_user, p_place) on conflict (user_id) do update set place_id = excluded.place_id, picked_at = timezone('utc', now());
end;
$$;

/** What the listing check needs: the place and the vendor's own number. The answer of the check is not kept, only that it was made. */
create function public.places_check_input(p_vendor uuid, p_staff uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_place text;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  select user_id into v_user from public.vendor_profiles where id = p_vendor;
  if v_user is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  v_place := coalesce((select place_id from public.vendor_places where user_id = v_user), (select google_place_id from public.prospects where vendor_profile_id = p_vendor));
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (p_staff::text, 'google_listing_checked', 'vendor_profiles', p_vendor, '{}'::jsonb);
  return jsonb_build_object('place_id', v_place, 'phone', (select phone_e164 from public.profiles where id = v_user));
end;
$$;

/** "Add as prospect" from the staff search: the place id, and what the staff member typed. */
create function public.admin_save_found_place(p_place text, p_note text, p_outcome text, p_category text default null, p_area text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  if coalesce(p_place, '') !~ '^[A-Za-z0-9_-]{10,255}$' then raise exception 'invalid_place' using errcode = '22023'; end if;
  if coalesce(p_outcome, '') not in ('not_called', 'no_answer', 'interested', 'not_interested', 'wrong_number', 'closed') then raise exception 'outcome_required' using errcode = '22023'; end if;
  v := public.admin_save_prospect(null, jsonb_build_object('source', 'google_places', 'category', p_category, 'area', p_area, 'notes', p_note, 'google_place_id', p_place, 'mine', true));
  update public.prospects set place_outcome = p_outcome where id = (v ->> 'id')::uuid;
  return v;
end;
$$;

create function public.admin_places_usage() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_month date := date_trunc('month', timezone('Africa/Lagos', now()))::date;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  return jsonb_build_object(
    'switches', (select jsonb_object_agg(key, enabled) from public.feature_switches where key in ('places_autocomplete_enabled', 'places_check_enabled', 'places_research_enabled')),
    'skus', (select jsonb_agg(jsonb_build_object('sku', s, 'cap', case when s = 'id_only' then null else public.usage_setting('places_' || s || '_cap', 0) end,
                     'priced', s = 'id_only' or public.usage_setting('places_' || s || '_cost', 0) > 0,
                     'used', (select coalesce(sum(u.requests), 0) from public.places_usage u where u.sku = s and u.day >= v_month),
                     'est_cost_minor', (select coalesce(sum(u.est_cost_minor), 0) from public.places_usage u where u.sku = s and u.day >= v_month)) order by n)
               from unnest(array['autocomplete', 'id_only', 'check', 'search', 'contact']) with ordinality x(s, n)),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', u.day, 'sku', u.sku, 'requests', u.requests) order by u.day desc, u.sku) from public.places_usage u where u.day >= v_month), '[]'::jsonb));
end;
$$;

select pg_temp.patch('public.admin_get_prospect(uuid)', array[
  $a$'google_place_id', p.google_place_id,$a$, $b$'google_place_id', p.google_place_id, 'place_outcome', p.place_outcome,$b$]);

revoke all on function public.places_reserve(text, uuid), public.places_vendor_pick(uuid, text), public.places_check_input(uuid, uuid) from public, anon, authenticated;
grant execute on function public.places_reserve(text, uuid), public.places_vendor_pick(uuid, text), public.places_check_input(uuid, uuid) to service_role;
revoke all on function public.places_may(text), public.admin_save_found_place(text, text, text, text, text), public.admin_places_usage() from public, anon;
grant execute on function public.places_may(text), public.admin_save_found_place(text, text, text, text, text), public.admin_places_usage() to authenticated;
notify pgrst, 'reload schema';
