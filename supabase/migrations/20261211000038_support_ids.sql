-- =============================================================================
-- Every request and lead has a short ID the buyer or vendor can quote to support.
-- Requests keep request_ref (now always filled). Leads get public_ref; lead_ref stays the internal key.
-- Down: supabase/rollbacks/20261211000038_support_ids.down.sql
-- =============================================================================

alter table public.vendor_leads add column if not exists public_ref text;

create or replace function public.new_public_id(p_prefix text)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id text;
begin
  loop
    v_id := p_prefix || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.requests where request_ref = v_id)
          and not exists (select 1 from public.vendor_leads where public_ref = v_id);
  end loop;
  return v_id;
end;
$$;
revoke all on function public.new_public_id(text) from public, anon, authenticated;
grant execute on function public.new_public_id(text) to service_role;

do $$
declare
  r record;
begin
  for r in select id from public.requests where coalesce(request_ref, '') = '' loop
    -- The same form the admin screens have shown for these until now, so an ID already quoted still works.
    update public.requests set request_ref = 'AA-' || upper(left(replace(r.id::text, '-', ''), 8)) where id = r.id;
  end loop;
  for r in select id from public.vendor_leads where public_ref is null loop
    update public.vendor_leads set public_ref = public.new_public_id('LD') where id = r.id;
  end loop;
end $$;
create unique index if not exists vendor_leads_public_ref_uidx on public.vendor_leads (public_ref);

create or replace function public.set_support_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'requests' then
    if coalesce(new.request_ref, '') = '' then
      new.request_ref := public.new_public_id('ASK');
    end if;
  elsif coalesce(new.public_ref, '') = '' then
    new.public_ref := public.new_public_id('LD');
  end if;
  return new;
end;
$$;
revoke all on function public.set_support_id() from public, anon, authenticated;
drop trigger if exists set_support_id on public.requests;
create trigger set_support_id before insert on public.requests for each row execute function public.set_support_id();
drop trigger if exists set_support_id on public.vendor_leads;
create trigger set_support_id before insert on public.vendor_leads for each row execute function public.set_support_id();

-- The vendor's lead page reads the ID with the rest of the lead.
alter function public.vendor_get_lead(uuid) rename to vendor_get_lead_pre38;
revoke all on function public.vendor_get_lead_pre38(uuid) from public, anon, authenticated;
grant execute on function public.vendor_get_lead_pre38(uuid) to service_role;

create or replace function public.vendor_get_lead(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Permission is checked underneath.
  v_lead jsonb := public.vendor_get_lead_pre38(p_lead_id);
begin
  return v_lead || jsonb_build_object('public_ref', (select public_ref from public.vendor_leads where id = p_lead_id));
end;
$$;
revoke all on function public.vendor_get_lead(uuid) from public, anon;
grant execute on function public.vendor_get_lead(uuid) to authenticated, service_role;

-- The booking page shows each side their own ID.
alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre38;
revoke all on function public.get_booking_plan_pre38(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre38(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan jsonb := public.get_booking_plan_pre38(p_booking_id);
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id;
  return v_plan || jsonb_build_object('support_id', case v_plan->>'caller_role'
    when 'vendor' then (select l.public_ref from public.vendor_leads l
                         where l.mission_id = b.mission_id and l.vendor_profile_id = b.vendor_profile_id
                         order by l.created_at desc limit 1)
    else (select r.request_ref from public.missions m join public.requests r on r.id = m.request_id where m.id = b.mission_id)
  end);
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- The admin request search also finds a request by one of its lead IDs.
do $$
declare
  v_def text;
  v_old constant text := 'position(upper(v_search) in upper(o.reference)) > 0';
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'admin_list_requests';
  if position(v_old in v_def) = 0 then
    raise exception 'admin_list_requests search clause not found';
  end if;
  execute replace(v_def, v_old,
    v_old || ' or exists (select 1 from public.vendor_leads vl where vl.request_id = o.id and vl.public_ref = upper(v_search))');
end $$;
