-- Prompt D, Part 2: where buyers wait and vendors are missing. A board, recruitment tasks, and a second try for waiting
-- requests when a vendor is approved. Both switches are off. Budgets show to staff as bands, never as figures.

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('511', p_sig, p_pairs);
$$;

insert into public.price_settings (key, value_minor, min_minor, max_minor, unit, grp, label) values
  ('readiness_gate_vendors', 15, 1, 200, 'count', 'supply', 'Approved vendors a category needs to be ready'),
  ('recruit_task_wait_hours', 24, 1, 336, 'hours', 'supply', 'Open a recruiting task when a request has waited')
on conflict (key) do nothing;
insert into public.feature_switches (key, enabled) values ('recruit_tasks_enabled', false), ('demand_rematch_enabled', false) on conflict (key) do nothing;

-- The gate was a number inside this function. It is now the setting, with the same value.
select pg_temp.patch('public.admin_catalog_health()', array[
  $a$  v_gate constant integer := 15;$a$, $b$  v_gate constant integer := public.usage_setting('readiness_gate_vendors', 15);$b$]);

create table public.recruit_tasks (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default 'RT-' || lpad((floor(random() * 1000000))::integer::text, 6, '0') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 2),
  category_slug text not null,
  area_slug text not null,
  waiting integer not null default 0 check (waiting >= 0),
  vendors integer not null default 0 check (vendors >= 0),
  gate integer not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  owner uuid,
  closed_reason text check (closed_reason in ('vendor_approved', 'nobody_waiting', 'staff')),
  closed_note text check (char_length(closed_note) <= 500),
  closed_by uuid,
  opened_at timestamptz not null default timezone('utc', now()),
  closed_at timestamptz
);
create unique index recruit_tasks_one_open on public.recruit_tasks (category_slug, area_slug) where status = 'open';
create index recruit_tasks_status on public.recruit_tasks (status, opened_at desc);

/** Vendors who were just approved, until their waiting requests have been tried again. */
create table public.supply_rematches (
  vendor_profile_id uuid primary key references public.vendor_profiles (id) on delete cascade,
  queued_at timestamptz not null default timezone('utc', now()),
  done_at timestamptz,
  leads integer not null default 0
);

alter table public.recruit_tasks enable row level security;
alter table public.supply_rematches enable row level security;
create policy recruit_tasks_staff on public.recruit_tasks for select to authenticated using (public.is_admin());
create policy supply_rematches_service on public.supply_rematches for all to service_role using (true) with check (true);
revoke all on public.recruit_tasks, public.supply_rematches from public, anon, authenticated;

create function public.budget_band(p_minor bigint) returns text
language sql immutable set search_path = public as $$
  select case when coalesce(p_minor, 0) <= 0 then 'none' when p_minor < 2000000 then 'under_20k' when p_minor < 5000000 then '20k_50k'
              when p_minor < 20000000 then '50k_200k' else 'over_200k' end;
$$;

/** Requests that are open and have no price from anyone. last_try is the newest lead, so a request that was just sent out is not a gap yet. */
create function public.supply_waiting() returns table (request_id uuid, category_slug text, area_slug text, service_slug text, created_at timestamptz, last_try timestamptz, vendors integer, band text)
language sql stable security definer set search_path = public as $$
  select r.id, r.category_slug, r.area_slug, (select i.service_slug from public.request_items i where i.request_id = r.id order by i.sort_order, i.created_at limit 1), r.created_at,
         greatest(r.created_at, l.newest), coalesce(l.n, 0), public.budget_band(coalesce(r.budget_max_minor, r.budget_min_minor))
    from public.requests r
    left join lateral (select max(v.created_at) as newest, count(*)::integer as n from public.vendor_leads v where v.request_id = r.id) l on true
   where r.status = 'active' and r.lifecycle in ('SUBMITTED', 'MATCHING', 'OUTREACH', 'COLLECTING', 'NEEDS_ADMIN')
     and not exists (select 1 from public.missions m where m.request_id = r.id and m.status in ('BOOKED', 'EXPIRED', 'CANCELLED'))
     and not exists (select 1 from public.quotes q where q.request_id = r.id and q.status <> 'draft')
     and not exists (select 1 from public.bookings b join public.missions m on m.id = b.mission_id where m.request_id = r.id);
$$;

/** Does this vendor offer one of the request's services? A vendor who listed no services in the category is taken to do all of them. */
create function public.supply_offers_service(p_vendor uuid, p_request uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.request_items i where i.request_id = r.id)
      or coalesce(jsonb_array_length(case when jsonb_typeof(s.list) = 'array' then s.list end), 0) = 0
      or exists (select 1 from public.request_items i where i.request_id = r.id and s.list ? i.service_slug)
    from public.requests r, public.vendor_profiles vp, lateral (select vp.onboarding_data -> 'serviceSlugsByCategory' -> r.category_slug as list) s
   where r.id = p_request and vp.id = p_vendor;
$$;

/** The rules nobody can set aside: one name for each that fails. An empty list means this vendor may get this lead. */
create function public.supply_hard_stops(p_vendor uuid, p_request uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when vp.status = 'suspended' then 'suspended' when vp.status <> 'approved' then 'not_approved' end,
    case when public.request_people_blocked(p_request, p_vendor) then 'blocked' end,
    case when exists (
      select 1 from public.requests r join public.request_items i on i.request_id = r.id
        join public.catalog_service_rules c on c.category_slug = r.category_slug and c.service_slug = i.service_slug and c.regulated
        cross join lateral jsonb_array_elements(c.required_documents) d
       where r.id = p_request and not exists (select 1 from public.vendor_usable_documents(p_vendor) u
             where u.kind::text = 'licence' and u.service_ref = c.category_slug || '/' || c.service_slug and u.requirement_key = d ->> 'key')) then 'documents_missing' end
  ], null) from public.vendor_profiles vp where vp.id = p_vendor;
$$;

/** Adds one vendor to a request and sends the normal lead. The caller has checked who may do this. */
create function public.supply_send_lead(p_request uuid, p_vendor uuid, p_reasons jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_mission uuid; v_user uuid; v_match uuid; v_res jsonb; v_rank integer;
begin
  if cardinality(public.supply_hard_stops(p_vendor, p_request)) > 0 then return jsonb_build_object('ok', false, 'reason', 'not_allowed'); end if;
  select id into v_mission from public.missions where request_id = p_request and status not in ('BOOKED', 'EXPIRED', 'CANCELLED') for update;
  if v_mission is null then return jsonb_build_object('ok', false, 'reason', 'not_open'); end if;
  if exists (select 1 from public.vendor_leads where request_id = p_request and vendor_profile_id = p_vendor) then return jsonb_build_object('ok', false, 'reason', 'already_sent'); end if;
  select user_id into v_user from public.vendor_profiles where id = p_vendor;
  select coalesce(max(rank), 0) + 1 into v_rank from public.request_matches where request_id = p_request;
  insert into public.request_matches (request_id, mission_id, vendor_profile_id, vendor_user_id, rank, wave, match_score, reasons, status)
  values (p_request, v_mission, p_vendor, v_user, v_rank, 1, 1, p_reasons, 'selected')
  on conflict (request_id, vendor_profile_id) do update set status = 'selected', reasons = excluded.reasons, wave = 1
  returning id into v_match;
  insert into public.mission_candidates (mission_id, vendor_profile_id, vendor_user_id, status, match_score) values (v_mission, p_vendor, v_user, 'selected', 1)
  on conflict (mission_id, vendor_profile_id) do update set status = 'selected';
  v_res := public.request_deliver_match_lead(v_match);
  if not coalesce((v_res ->> 'ok')::boolean, false) then
    -- Nothing left half done: the vendor can be tried again later.
    delete from public.request_matches where id = v_match and status = 'selected';
    delete from public.mission_candidates where mission_id = v_mission and vendor_profile_id = p_vendor and status = 'selected';
    return jsonb_build_object('ok', false, 'reason', coalesce(v_res ->> 'reason', 'not_sent'));
  end if;
  update public.requests set lifecycle = 'MATCHING' where id = p_request and lifecycle = 'SUBMITTED';
  update public.requests set lifecycle = 'OUTREACH' where id = p_request and lifecycle in ('MATCHING', 'NEEDS_ADMIN');
  update public.missions set status = 'OUTREACH', state_entered_at = timezone('utc', now()) where id = v_mission and status in ('SEARCHING', 'OUTREACH');
  return jsonb_build_object('ok', true, 'lead_id', v_res ->> 'leadId');
end;
$$;

create function public.supply_on_vendor_approved() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.supply_rematches (vendor_profile_id) values (new.id)
  on conflict (vendor_profile_id) do update set queued_at = timezone('utc', now()), done_at = null, leads = 0;
  return new;
exception when others then
  -- An approval never fails because of this queue.
  perform public.ops_alert('supply_on_vendor_approved', sqlstate);
  return new;
end;
$$;
create trigger zz_supply_rematch after update of status on public.vendor_profiles for each row
  when (new.status = 'approved' and old.status is distinct from new.status) execute function public.supply_on_vendor_approved();

/** Tries the waiting requests again for one approved vendor. The buyer hears of it by the notice every sent lead makes. */
create function public.supply_rematch_vendor(p_vendor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.vendor_profiles; r record; v_res jsonb; v_sent integer := 0; v_full boolean := false;
begin
  select * into v from public.vendor_profiles where id = p_vendor;
  if v.id is null or v.status <> 'approved' then return jsonb_build_object('sent', 0, 'full', false); end if;
  for r in select w.request_id from public.supply_waiting() w
            where w.category_slug = any (v.category_slugs) and public.vendor_covers_request_area(v.area_slugs, w.area_slug) and public.supply_offers_service(p_vendor, w.request_id)
              and not exists (select 1 from public.request_vendor_exclusions x where x.request_id = w.request_id and x.vendor_profile_id = p_vendor)
              and not exists (select 1 from public.request_direct_vendors d where d.request_id = w.request_id and d.vendor_profile_id <> p_vendor and d.opened_at is null)
              and not exists (select 1 from public.vendor_leads l where l.request_id = w.request_id and l.vendor_profile_id = p_vendor)
            order by w.created_at limit 20 loop
    v_res := public.supply_send_lead(r.request_id, p_vendor, jsonb_build_array(jsonb_build_object('code', 'approved'), jsonb_build_object('code', 'new_vendor')));
    if (v_res ->> 'ok')::boolean then v_sent := v_sent + 1; end if;
    if v_res ->> 'reason' = 'daily_cap' then v_full := true; exit; end if;
  end loop;
  return jsonb_build_object('sent', v_sent, 'full', v_full);
end;
$$;

/** Every ten minutes: waiting requests for new vendors, then tasks opened and closed. */
create function public.supply_demand_run() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v_res jsonb; v_leads integer := 0; v_opened integer := 0; v_closed integer := 0; v_more integer;
  v_gate integer := public.usage_setting('readiness_gate_vendors', 15);
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not pg_try_advisory_xact_lock(hashtext('supply_demand_run')) then return jsonb_build_object('busy', true); end if;
  delete from public.supply_rematches where queued_at < timezone('utc', now()) - interval '3 days';
  if public.feature_on('demand_rematch_enabled') then
    for r in select vendor_profile_id from public.supply_rematches where done_at is null order by queued_at limit 50 loop
      begin
        v_res := public.supply_rematch_vendor(r.vendor_profile_id);
        v_leads := v_leads + (v_res ->> 'sent')::integer;
        update public.supply_rematches set leads = leads + (v_res ->> 'sent')::integer, done_at = case when (v_res ->> 'full')::boolean then null else timezone('utc', now()) end
         where vendor_profile_id = r.vendor_profile_id;
        if (v_res ->> 'sent')::integer > 0 then
          update public.recruit_tasks t set status = 'closed', closed_reason = 'vendor_approved', closed_at = timezone('utc', now())
            from public.vendor_profiles v where v.id = r.vendor_profile_id and t.status = 'open' and t.category_slug = any (v.category_slugs) and public.vendor_covers_request_area(v.area_slugs, t.area_slug);
          get diagnostics v_more = row_count;
          v_closed := v_closed + v_more;
        end if;
      exception when others then
        perform public.ops_alert('supply_rematch', sqlstate);
        update public.supply_rematches set done_at = timezone('utc', now()) where vendor_profile_id = r.vendor_profile_id;
      end;
    end loop;
  end if;
  update public.recruit_tasks t set status = 'closed', closed_reason = 'nobody_waiting', closed_at = timezone('utc', now())
   where t.status = 'open' and not exists (select 1 from public.supply_waiting() w where w.category_slug = t.category_slug and w.area_slug = t.area_slug);
  get diagnostics v_more = row_count;
  v_closed := v_closed + v_more;
  if public.feature_on('recruit_tasks_enabled') then
    with place as (
      select w.category_slug, w.area_slug, count(*)::integer as waiting from public.supply_waiting() w
       where w.last_try < timezone('utc', now()) - make_interval(hours => public.usage_setting('recruit_task_wait_hours', 24)) group by 1, 2
    ), counted as (
      select p.*, (select count(*)::integer from public.vendor_profiles v where v.status = 'approved' and p.category_slug = any (v.category_slugs)) as vendors from place p
    )
    insert into public.recruit_tasks (category_slug, area_slug, waiting, vendors, gate)
    select category_slug, area_slug, waiting, vendors, v_gate from counted where vendors < v_gate
    on conflict (category_slug, area_slug) where status = 'open' do update set waiting = excluded.waiting, vendors = excluded.vendors, gate = excluded.gate;
    get diagnostics v_opened = row_count;
  end if;
  return jsonb_build_object('leads', v_leads, 'open_tasks', v_opened, 'closed', v_closed);
end;
$$;
select cron.schedule('askalert-supply-demand', '*/10 * * * *', $job$select public.supply_demand_run();$job$);

create function public.admin_demand_board(p_weeks integer default 4, p_category text default null, p_area text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_gate integer := public.usage_setting('readiness_gate_vendors', 15); v_from timestamptz := date_trunc('week', timezone('utc', now())) - make_interval(weeks => greatest(least(coalesce(p_weeks, 4), 26), 1) - 1);
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  return (with g as (
    select w.category_slug, coalesce(w.service_slug, '') as service_slug, w.area_slug, date_trunc('week', w.created_at)::date as week, count(*)::integer as waiting,
           count(*) filter (where w.vendors = 0)::integer as nobody, sum(w.vendors)::integer as vendors, min(w.created_at) as oldest, w.band
      from public.supply_waiting() w
     where w.created_at >= v_from and (p_category is null or w.category_slug = p_category) and (p_area is null or w.area_slug = p_area) group by 1, 2, 3, 4, w.band
  ), rows as (
    select category_slug, service_slug, area_slug, week, sum(waiting)::integer as waiting, sum(nobody)::integer as nobody, sum(vendors)::integer as vendors, min(oldest) as oldest, jsonb_object_agg(band, waiting) as bands
      from g group by 1, 2, 3, 4
  )
  select jsonb_build_object('gate', v_gate, 'rows', coalesce(jsonb_agg(jsonb_build_object('category', x.category_slug, 'service', nullif(x.service_slug, ''), 'area', x.area_slug, 'week', x.week,
           'waiting', x.waiting, 'nobody', x.nobody, 'asked', x.vendors, 'oldest_hours', floor(extract(epoch from timezone('utc', now()) - x.oldest) / 3600)::integer, 'bands', x.bands,
           'approved', (select count(*) from public.vendor_profiles v where v.status = 'approved' and x.category_slug = any (v.category_slugs)),
           'approved_here', (select count(*) from public.vendor_profiles v where v.status = 'approved' and x.category_slug = any (v.category_slugs) and public.vendor_covers_request_area(v.area_slugs, x.area_slug)))
         order by x.waiting desc, x.oldest), '[]'::jsonb)) from (select * from rows order by waiting desc, oldest limit 200) x);
end;
$$;

create function public.admin_list_recruit_tasks(p_open boolean default true) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'ref', t.ref, 'category', t.category_slug, 'area', t.area_slug, 'waiting', t.waiting, 'vendors', t.vendors, 'gate', t.gate,
           'mine', t.owner is not distinct from auth.uid(), 'taken', t.owner is not null, 'opened_at', t.opened_at, 'closed_at', t.closed_at, 'closed_reason', t.closed_reason) order by t.waiting desc, t.opened_at)
         from (select * from public.recruit_tasks where (status = 'open') = coalesce(p_open, true) order by opened_at desc limit 200) t), '[]'::jsonb);
end;
$$;

create function public.admin_act_recruit_task(p_id uuid, p_action text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.recruit_tasks; v_note text;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  if p_action not in ('take', 'leave', 'close') then raise exception 'action_invalid' using errcode = '22023'; end if;
  if p_action = 'close' then v_note := public.request_admin_reason(p_note, true); end if;
  select * into t from public.recruit_tasks where id = p_id for update;
  if t.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if t.status <> 'open' then raise exception 'not_open' using errcode = '22023'; end if;
  if p_action = 'close' then
    update public.recruit_tasks set status = 'closed', closed_reason = 'staff', closed_note = v_note, closed_by = auth.uid(), closed_at = timezone('utc', now()) where id = p_id;
  else
    update public.recruit_tasks set owner = case when p_action = 'take' then auth.uid() end where id = p_id;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'recruit_task_' || p_action, 'recruit_tasks', p_id, jsonb_build_object('ref', t.ref));
  return jsonb_build_object('ok', true);
end;
$$;

-- The menu shows how many recruiting tasks nobody has taken.
select pg_temp.patch('public.admin_menu_counts()', array[
  $a$      '/plug', (select count(*) from public.plug_reviews r where r.status = 'OPEN'));$a$,
  $b$      '/plug', (select count(*) from public.plug_reviews r where r.status = 'OPEN'),
      '/supply', (select count(*) from public.recruit_tasks t where t.status = 'open' and t.owner is null));$b$]);

revoke all on function public.budget_band(bigint), public.supply_waiting(), public.supply_offers_service(uuid, uuid), public.supply_hard_stops(uuid, uuid), public.supply_send_lead(uuid, uuid, jsonb),
  public.supply_on_vendor_approved(), public.supply_rematch_vendor(uuid), public.supply_demand_run() from public, anon, authenticated;
grant execute on function public.supply_demand_run() to service_role;
revoke all on function public.admin_demand_board(integer, text, text), public.admin_list_recruit_tasks(boolean), public.admin_act_recruit_task(uuid, text, text) from public, anon;
grant execute on function public.admin_demand_board(integer, text, text), public.admin_list_recruit_tasks(boolean), public.admin_act_recruit_task(uuid, text, text) to authenticated;
notify pgrst, 'reload schema';
