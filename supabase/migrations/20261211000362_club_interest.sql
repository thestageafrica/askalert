-- Phase 15, prompt 153: the Import side before any money: interest, notify me, product requests, business
-- details. Down: supabase/rollbacks/20261211000362_club_interest.down.sql

create table if not exists public.club_interest (
  batch_id      uuid not null references public.club_batches (id) on delete cascade,
  user_id       uuid not null,
  units         integer not null check (units > 0),
  ceiling_minor integer check (ceiling_minor > 0),
  priority      boolean not null default false,
  status        text not null default 'active' check (status in ('active', 'withdrawn')),
  changes       integer not null default 0,
  updated_at    timestamptz not null default timezone('utc', now()),
  primary key (batch_id, user_id)
);
create table if not exists public.club_watchers (
  user_id    uuid primary key,
  created_at timestamptz not null default timezone('utc', now())
);
create table if not exists public.club_product_requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null,
  name         text not null check (length(name) between 3 and 120),
  details      text not null default '' check (length(details) <= 1000),
  quantity     integer not null check (quantity between 1 and 100000),
  budget_minor integer check (budget_minor > 0),
  status       text not null default 'new' check (status in ('new', 'reviewing', 'planned', 'declined')),
  created_at   timestamptz not null default timezone('utc', now())
);
create table if not exists public.club_business (
  user_id       uuid primary key,
  business_name text not null check (length(business_name) between 2 and 120),
  cac_number    text check (length(cac_number) <= 20),
  verified      boolean not null default false,
  max_units     integer check (max_units between 1 and 10000),
  updated_at    timestamptz not null default timezone('utc', now())
);

do $$
declare t text;
begin
  foreach t in array array['club_interest', 'club_watchers', 'club_product_requests', 'club_business'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

create or replace function public.club_unit_limit(p_user uuid, p_product uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select max_units from public.club_business where user_id = p_user and verified), p.max_units)
    from public.club_products p where p.id = p_product;
$$;
revoke all on function public.club_unit_limit(uuid, uuid) from public, anon, authenticated;

create or replace function public.club_batch_card(b public.club_batches, p_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'state', b.state, 'name', p.name, 'description', p.description, 'category', p.category,
    'image_url', p.image_url, 'unit_label', p.unit_label, 'units_per_carton', p.units_per_carton, 'demo', p.demo,
    'min_units', p.min_units, 'max_units', public.club_unit_limit(p_user, p.id),
    'unit_minor', (b.price->>'unit_minor')::integer, 'vat_minor', (b.price->>'vat_minor')::integer,
    'unit_total_minor', (b.price->>'unit_total_minor')::integer,
    'closes_at', b.interest_closes_at, 'window_ends_at', b.window_ends_at,
    'delivery_from', b.delivery_from, 'delivery_to', b.delivery_to,
    'interested', case when b.show_interest_count then (select count(*) from public.club_interest i where i.batch_id = b.id and i.status = 'active') end,
    'mine', (select jsonb_build_object('units', i.units, 'ceiling_minor', i.ceiling_minor) from public.club_interest i
              where i.batch_id = b.id and i.user_id = p_user and i.status = 'active'))
    from public.club_products p where p.id = b.product_id;
$$;
revoke all on function public.club_batch_card(public.club_batches, uuid) from public, anon, authenticated;

create or replace function public.club_list_open()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  return jsonb_build_object(
    'batches', coalesce((select jsonb_agg(public.club_batch_card(b, v_uid) order by b.created_at desc)
      from public.club_batches b join public.club_products p on p.id = b.product_id
     where p.published and b.state in ('INTEREST', 'GATE_READY', 'PAYMENT_OPEN')
       and (not p.demo or exists (select 1 from public.club_testers t where t.user_id = v_uid))), '[]'::jsonb),
    'watching', exists (select 1 from public.club_watchers where user_id = v_uid),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'quantity', quantity, 'status', status) order by created_at desc)
       from public.club_product_requests where user_id = v_uid), '[]'::jsonb),
    'business', (select jsonb_build_object('business_name', business_name, 'cac_number', cac_number, 'verified', verified)
       from public.club_business where user_id = v_uid));
end;
$$;
revoke all on function public.club_list_open() from public, anon;
grant execute on function public.club_list_open() to authenticated, service_role;

create or replace function public.club_set_interest(p_batch uuid, p_units integer, p_ceiling_minor integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import'); b public.club_batches; p public.club_products; i public.club_interest;
begin
  select * into b from public.club_batches where id = p_batch;
  select * into p from public.club_products where id = b.product_id;
  if b.id is null or not p.published or b.state not in ('INTEREST', 'GATE_READY') then
    raise exception 'interest_closed' using errcode = '22023';
  end if;
  select * into i from public.club_interest where batch_id = p_batch and user_id = v_uid for update;
  if i.changes >= 10 and i.updated_at > timezone('utc', now()) - interval '1 hour' then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if p_units = 0 then
    update public.club_interest set status = 'withdrawn', changes = changes + 1, updated_at = timezone('utc', now())
     where batch_id = p_batch and user_id = v_uid;
    return jsonb_build_object('ok', true, 'withdrawn', true);
  end if;
  if p_units < p.min_units or p_units > public.club_unit_limit(v_uid, p.id) or (p_ceiling_minor is not null and p_ceiling_minor <= 0) then
    raise exception 'units_invalid' using errcode = '22023';
  end if;
  insert into public.club_interest (batch_id, user_id, units, ceiling_minor) values (p_batch, v_uid, p_units, p_ceiling_minor)
  on conflict (batch_id, user_id) do update set units = excluded.units, ceiling_minor = excluded.ceiling_minor, status = 'active',
    changes = case when club_interest.updated_at > timezone('utc', now()) - interval '1 hour' then club_interest.changes + 1 else 1 end,
    updated_at = timezone('utc', now());
  perform public.club_tell(v_uid, 'import', 'Interest saved', 'This is not a payment or an order. We will tell you if payment opens.',
    'club.interest:' || p_batch::text || ':' || v_uid::text);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_set_interest(uuid, integer, integer) from public, anon;
grant execute on function public.club_set_interest(uuid, integer, integer) to authenticated, service_role;

create or replace function public.club_watch(p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  if coalesce(p_on, false) then
    insert into public.club_watchers (user_id) values (v_uid) on conflict (user_id) do nothing;
  else
    delete from public.club_watchers where user_id = v_uid;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_watch(boolean) from public, anon;
grant execute on function public.club_watch(boolean) to authenticated, service_role;

create or replace function public.club_request_product(p_name text, p_details text, p_quantity integer, p_budget_minor integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  if (select count(*) from public.club_product_requests where user_id = v_uid and created_at > timezone('utc', now()) - interval '1 day') >= 5 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  insert into public.club_product_requests (user_id, name, details, quantity, budget_minor)
  values (v_uid, btrim(p_name), btrim(coalesce(p_details, '')), p_quantity, p_budget_minor);
  perform public.club_tell(v_uid, 'import', 'Request received', 'We will look at it and update its status here.', null);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_request_product(text, text, integer, integer) from public, anon;
grant execute on function public.club_request_product(text, text, integer, integer) to authenticated, service_role;

create or replace function public.club_save_business(p_name text, p_cac text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  insert into public.club_business (user_id, business_name, cac_number) values (v_uid, btrim(p_name), nullif(btrim(coalesce(p_cac, '')), ''))
  on conflict (user_id) do update set business_name = excluded.business_name, cac_number = excluded.cac_number,
    verified = false, max_units = null, updated_at = timezone('utc', now());
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_save_business(text, text) from public, anon;
grant execute on function public.club_save_business(text, text) to authenticated, service_role;

-- Demand: counts and units by price ceiling. No member is named.
create or replace function public.admin_club_demand(p_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b public.club_batches; v_price integer; v_qualified integer;
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  select * into b from public.club_batches where id = p_batch;
  v_price := (b.price->>'unit_total_minor')::integer;
  select coalesce(sum(units), 0) into v_qualified from public.club_interest
   where batch_id = p_batch and status = 'active' and (ceiling_minor is null or ceiling_minor >= v_price);
  return jsonb_build_object(
    'people', (select count(*) from public.club_interest where batch_id = p_batch and status = 'active'),
    'units', (select coalesce(sum(units), 0) from public.club_interest where batch_id = p_batch and status = 'active'),
    'qualified_units', v_qualified,
    'needed_units', ceil(b.target_units * b.gate_multiple)::integer,
    'supplier_confirmed', b.supplier_confirmed,
    'gate_open', v_qualified >= ceil(b.target_units * b.gate_multiple) and b.supplier_confirmed,
    'curve', case when public.has_admin_role(array['admin_super', 'admin_finance']) then coalesce((
       select jsonb_agg(jsonb_build_object('ceiling_minor', c.ceiling_minor, 'units', c.units) order by c.ceiling_minor desc nulls first)
         from (select ceiling_minor, sum(units) as units from public.club_interest where batch_id = p_batch and status = 'active' group by 1) c), '[]'::jsonb)
     else '[]'::jsonb end);
end;
$$;
revoke all on function public.admin_club_demand(uuid) from public, anon;
grant execute on function public.admin_club_demand(uuid) to authenticated, service_role;

create or replace function public.admin_club_requests(p_id uuid default null, p_status text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  if p_id is not null then
    perform public.club_staff(array['admin_super', 'admin_operations']);
    update public.club_product_requests set status = p_status where id = p_id;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'club_request_status', 'club_product_requests', p_id, jsonb_build_object('status', p_status));
  end if;
  perform public.staff_read_record('club_product_requests', null);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'details', details, 'quantity', quantity,
      'budget_minor', case when public.has_admin_role(array['admin_super', 'admin_finance']) then budget_minor end,
      'status', status, 'created_at', created_at) order by created_at desc)
    from (select * from public.club_product_requests order by created_at desc limit 200) r), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_club_requests(uuid, text) from public, anon;
grant execute on function public.admin_club_requests(uuid, text) to authenticated, service_role;

create or replace function public.admin_verify_club_business(p_user_id uuid, p_verified boolean, p_max_units integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  update public.club_business set verified = coalesce(p_verified, false),
         max_units = case when p_verified then p_max_units end where user_id = p_user_id;
  if not found then
    raise exception 'business_not_found' using errcode = '22023';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_business_checked', 'club_business', p_user_id,
          jsonb_build_object('verified', p_verified, 'max_units', p_max_units));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_verify_club_business(uuid, boolean, integer, text) from public, anon;
grant execute on function public.admin_verify_club_business(uuid, boolean, integer, text) to authenticated, service_role;

-- The business details to check. Reading them is recorded.
create or replace function public.admin_list_club_businesses()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  perform public.staff_read_record('club_business', null);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', user_id, 'business_name', business_name, 'cac_number', cac_number,
      'verified', verified) order by verified, updated_at desc) from public.club_business), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_club_businesses() from public, anon;
grant execute on function public.admin_list_club_businesses() to authenticated, service_role;

notify pgrst, 'reload schema';
