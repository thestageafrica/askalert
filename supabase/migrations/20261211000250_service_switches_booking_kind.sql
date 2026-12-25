-- =============================================================================
-- Travel & Tour slice 1.
--  * service_switches: per-category and per-service switches, seeded OFF. No row means on, so other services are unchanged.
--  * catalog_booking_kinds: which catalog services use a booking kind other than on_site_job. Kept here and not in
--    the published catalog, so code deployed before this can never reject a newly published catalog.
--  * requests / request_items / bookings / quotes: server-side refusal and the kind, by trigger, for every path.
-- A request made before a switch was turned off carries on: the refusal compares when the request was made.
-- Down: supabase/rollbacks/20261211000250_service_switches_booking_kind.down.sql
-- =============================================================================

create table public.service_switches (
  category_slug text not null check (char_length(category_slug) between 1 and 80),
  service_slug text not null default '' check (char_length(service_slug) <= 80),
  enabled boolean not null default false,
  reason text,
  updated_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (category_slug, service_slug)
);
alter table public.service_switches enable row level security;
revoke all on table public.service_switches from public, anon, authenticated;
grant select on table public.service_switches to authenticated, service_role;
create policy service_switches_super_read on public.service_switches
  for select to authenticated using (public.has_admin_role(array['admin_super']));

insert into public.service_switches (category_slug, service_slug) values
  ('travel-tour', ''),
  ('auto-services', 'airport-transfer');

create table public.catalog_booking_kinds (
  category_slug text not null,
  service_slug text not null,
  booking_kind text not null check (booking_kind in ('on_site_job', 'scheduled_service')),
  created_at timestamptz not null default timezone('utc', now()),
  primary key (category_slug, service_slug)
);
alter table public.catalog_booking_kinds enable row level security;
revoke all on table public.catalog_booking_kinds from public, anon, authenticated;
grant select on table public.catalog_booking_kinds to anon, authenticated, service_role;
create policy catalog_booking_kinds_read on public.catalog_booking_kinds for select to anon, authenticated using (true);
insert into public.catalog_booking_kinds (category_slug, service_slug, booking_kind)
values ('auto-services', 'airport-transfer', 'scheduled_service');

alter table public.requests add column booking_kind text not null default 'on_site_job'
  check (booking_kind in ('on_site_job', 'scheduled_service'));
alter table public.bookings add column booking_kind text not null default 'on_site_job'
  check (booking_kind in ('on_site_job', 'scheduled_service'));

-- True when new work may not start for this row, for a request made at p_made_at.
create or replace function public.service_switch_refuses(p_category text, p_service text, p_made_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.service_switches s
     where s.category_slug = p_category
       and s.service_slug in ('', coalesce(p_service, ''))
       and not s.enabled
       and p_made_at >= s.updated_at
  );
$$;
revoke all on function public.service_switch_refuses(text, text, timestamptz) from public, anon, authenticated;

create or replace function public.requests_service_switch_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.service_switch_refuses(new.category_slug, '', new.created_at) then
    raise exception 'service_not_available: This service is not available right now.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.requests_service_switch_guard() from public, anon, authenticated;
create trigger requests_service_switch_guard
before insert or update of category_slug on public.requests
for each row execute function public.requests_service_switch_guard();

create or replace function public.request_items_service_switch_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_category text;
  v_made timestamptz;
  v_kind text;
begin
  select r.category_slug, r.created_at into v_category, v_made from public.requests r where r.id = new.request_id;
  if public.service_switch_refuses(v_category, new.service_slug, v_made) then
    raise exception 'service_not_available: This service is not available right now.' using errcode = '22023';
  end if;

  select coalesce(max(k.booking_kind), 'on_site_job') into v_kind
    from public.catalog_booking_kinds k
   where k.category_slug = v_category and k.service_slug = new.service_slug and v_made >= k.created_at;

  -- One request holds one booking kind.
  if exists (
    select 1
      from public.request_items i
      left join public.catalog_booking_kinds k
        on k.category_slug = v_category and k.service_slug = i.service_slug and v_made >= k.created_at
     where i.request_id = new.request_id
       and i.id <> new.id
       and coalesce(k.booking_kind, 'on_site_job') <> v_kind
  ) then
    raise exception 'booking_kind_mixed: Book the airport transfer on its own request.' using errcode = '22023';
  end if;

  update public.requests set booking_kind = v_kind where id = new.request_id and booking_kind <> v_kind;
  return new;
end;
$$;
revoke all on function public.request_items_service_switch_guard() from public, anon, authenticated;
create trigger request_items_service_switch_guard
before insert or update of service_slug on public.request_items
for each row execute function public.request_items_service_switch_guard();

create or replace function public.bookings_copy_booking_kind()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select coalesce(r.booking_kind, 'on_site_job') into new.booking_kind
    from public.missions m join public.requests r on r.id = m.request_id
   where m.id = new.mission_id;
  new.booking_kind := coalesce(new.booking_kind, 'on_site_job');
  return new;
end;
$$;
revoke all on function public.bookings_copy_booking_kind() from public, anon, authenticated;
create trigger bookings_copy_booking_kind
before insert on public.bookings
for each row execute function public.bookings_copy_booking_kind();

-- A scheduled service has a price, never a paid visit first.
create or replace function public.quotes_booking_kind_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.kind = 'inspection_offer' or new.quote_type = 'inspection_first')
     and exists (select 1 from public.requests r where r.id = new.request_id and r.booking_kind <> 'on_site_job') then
    raise exception 'inspection_not_for_this_booking: Send a price for this service.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.quotes_booking_kind_guard() from public, anon, authenticated;
-- Named to run after the trigger that fills quote_type.
create trigger zz_quotes_booking_kind_guard
before insert or update on public.quotes
for each row execute function public.quotes_booking_kind_guard();

-- The flags every surface reads, signed out too. A key is on only when its category is on as well.
create or replace function public.public_service_switches()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(
           case when s.service_slug = '' then s.category_slug else s.category_slug || '/' || s.service_slug end,
           s.enabled and not exists (
             select 1 from public.service_switches c
              where c.category_slug = s.category_slug and c.service_slug = '' and not c.enabled)
         ), '{}'::jsonb)
    from public.service_switches s;
$$;
revoke all on function public.public_service_switches() from public;
grant execute on function public.public_service_switches() to anon, authenticated, service_role;

create or replace function public.admin_get_service_switches()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'category_slug', s.category_slug,
             'service_slug', s.service_slug,
             'enabled', s.enabled,
             'changed_by', case when s.updated_by is null then null else coalesce(nullif(p.display_name, ''), 'Admin') end,
             'changed_at', case when s.updated_by is null then null else s.updated_at end,
             'reason', s.reason) order by s.category_slug, s.service_slug), '[]'::jsonb)
      from public.service_switches s
      left join public.profiles p on p.id = s.updated_by
  );
end;
$$;
revoke all on function public.admin_get_service_switches() from public, anon;
grant execute on function public.admin_get_service_switches() to authenticated;

-- Only the listed switches can be changed: a typo can never switch off another service.
create or replace function public.admin_set_service_switch(p_category text, p_service text, p_enabled boolean, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_on boolean := coalesce(p_enabled, false);
  v_service text := coalesce(p_service, '');
  v_old boolean;
  v_reason text;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select enabled into v_old from public.service_switches
   where category_slug = p_category and service_slug = v_service for update;
  if not found then
    raise exception 'switch_not_found' using errcode = '22023';
  end if;
  if v_old = v_on then
    return jsonb_build_object('ok', true, 'enabled', v_on, 'changed', false);
  end if;
  v_reason := public.admin_reason_clean(p_reason, true);
  update public.service_switches
     set enabled = v_on, reason = v_reason, updated_by = auth.uid(), updated_at = timezone('utc', now())
   where category_slug = p_category and service_slug = v_service;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'service_switch_changed', 'service_switches', null,
          jsonb_build_object('category', p_category, 'service', v_service, 'enabled', v_on, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'enabled', v_on, 'changed', true);
end;
$$;
revoke all on function public.admin_set_service_switch(text, text, boolean, text) from public, anon;
grant execute on function public.admin_set_service_switch(text, text, boolean, text) to authenticated;
