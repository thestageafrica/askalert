-- Phase 15, prompt 152: suppliers, products, batches and one price function. All money is integer kobo and
-- dollar figures integer cents. Cost and margin are for super admin and finance; members see prices only.
-- Down: supabase/rollbacks/20261211000361_club_products.down.sql

create table if not exists public.club_suppliers (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 2 and 120),
  notes      text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default timezone('utc', now())
);
create table if not exists public.club_restricted_items (
  term text primary key check (term = lower(term) and length(term) between 3 and 60)
);
create table if not exists public.club_products (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(btrim(name)) between 2 and 120),
  description      text not null default '' check (length(description) <= 4000),
  category         text not null check (length(category) between 2 and 60),
  image_url        text check (image_url is null or image_url like 'https://%'),
  unit_label       text not null default 'unit',
  units_per_carton integer not null default 1 check (units_per_carton >= 1),
  min_units        integer not null default 1 check (min_units >= 1),
  max_units        integer not null default 10 check (max_units >= 1),
  supplier_id      uuid references public.club_suppliers (id),
  published        boolean not null default false,
  demo             boolean not null default false,
  created_at       timestamptz not null default timezone('utc', now()),
  check (max_units >= min_units)
);
create table if not exists public.club_batches (
  id                 uuid primary key default gen_random_uuid(),
  product_id         uuid not null references public.club_products (id),
  state              text not null default 'DRAFT' check (state in ('DRAFT', 'INTEREST', 'GATE_READY', 'PAYMENT_OPEN', 'LOCKED',
                       'ORDERED', 'IN_TRANSIT', 'ARRIVED_HUB', 'READY', 'COMPLETED', 'UNDER_TARGET', 'CANCELLED', 'REFUNDING', 'REFUNDED')),
  target_units       integer not null check (target_units between 1 and 100000),
  gate_multiple      numeric(4,2) not null default 2.5 check (gate_multiple between 1 and 10),
  interest_closes_at timestamptz,
  window_hours       integer not null default 72 check (window_hours between 1 and 168),
  priority_hours     integer not null default 12 check (priority_hours between 0 and 72),
  window_opened_at   timestamptz,
  window_ends_at     timestamptz,
  extended           boolean not null default false,
  cost               jsonb not null,
  rate_kobo_per_usd  integer not null check (rate_kobo_per_usd > 0),
  rate_source        text not null check (length(rate_source) between 3 and 120),
  rate_at            timestamptz not null default timezone('utc', now()),
  fx_buffer_pct      numeric(5,2) not null default 5 check (fx_buffer_pct between 0 and 50),
  price              jsonb not null,
  supplier_confirmed boolean not null default false,
  delivery_from      date,
  delivery_to        date,
  show_interest_count boolean not null default false,
  created_at         timestamptz not null default timezone('utc', now())
);
create table if not exists public.club_batch_events (
  id         bigint generated always as identity primary key,
  batch_id   uuid not null references public.club_batches (id) on delete cascade,
  from_state text,
  to_state   text not null,
  actor      uuid,
  note       text not null default '',
  created_at timestamptz not null default timezone('utc', now())
);

do $$
declare t text;
begin
  foreach t in array array['club_suppliers', 'club_restricted_items', 'club_products', 'club_batches', 'club_batch_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

insert into public.club_restricted_items (term) values
  ('weapon'), ('ammunition'), ('medicine'), ('drug'), ('tobacco'), ('vape'), ('alcohol'), ('fireworks'), ('used clothing')
on conflict (term) do nothing;

-- Per unit, in kobo. Goods costs are dollars converted with the buffer and rounded up to a whole naira. VAT is
-- today's rule: on AskAlert's fee only.
create or replace function public.club_price(p_cost jsonb, p_rate_kobo_per_usd integer, p_buffer_pct numeric)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  r public.rate_settings;
  v_usd bigint; v_goods integer; v_local integer; v_fee integer; v_vat integer := 0;
  k text;
begin
  foreach k in array array['product_usd_cents', 'shipping_usd_cents', 'duty_usd_cents', 'handling_usd_cents', 'local_minor', 'fee_minor'] loop
    if jsonb_typeof(p_cost->k) is distinct from 'number' or (p_cost->>k)::numeric < 0 or (p_cost->>k)::numeric % 1 <> 0 then
      raise exception 'cost_invalid: %', k using errcode = '22023';
    end if;
  end loop;
  v_usd := (p_cost->>'product_usd_cents')::bigint + (p_cost->>'shipping_usd_cents')::bigint
         + (p_cost->>'duty_usd_cents')::bigint + (p_cost->>'handling_usd_cents')::bigint;
  v_goods := (ceil(v_usd * p_rate_kobo_per_usd * (1 + p_buffer_pct / 100) / 100 / 100) * 100)::integer;
  v_local := (p_cost->>'local_minor')::integer;
  v_fee := (p_cost->>'fee_minor')::integer;
  r := public.get_active_rate_settings();
  if coalesce(r.vat_enabled, false) and not coalesce(r.prices_include_vat, false) then
    v_vat := floor(v_fee::numeric * r.vat_pct / 100 + 0.5)::integer;
    v_vat := (ceil(v_vat / 100.0) * 100)::integer;
  end if;
  if v_goods + v_local + v_fee <= 0 then
    raise exception 'cost_invalid: zero' using errcode = '22023';
  end if;
  return jsonb_build_object('goods_minor', v_goods, 'local_minor', v_local, 'fee_minor', v_fee, 'vat_minor', v_vat,
    'unit_minor', v_goods + v_local + v_fee, 'unit_total_minor', v_goods + v_local + v_fee + v_vat,
    'usd_cents', v_usd, 'rate_kobo_per_usd', p_rate_kobo_per_usd, 'buffer_pct', p_buffer_pct);
end;
$$;
revoke all on function public.club_price(jsonb, integer, numeric) from public, anon, authenticated;

create or replace function public.club_set_state(p_batch uuid, p_to text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare v_from text;
begin
  select state into v_from from public.club_batches where id = p_batch for update;
  update public.club_batches set state = p_to where id = p_batch;
  insert into public.club_batch_events (batch_id, from_state, to_state, actor, note)
  values (p_batch, v_from, p_to, auth.uid(), left(coalesce(p_note, ''), 500));
end;
$$;
revoke all on function public.club_set_state(uuid, text, text) from public, anon, authenticated;

create or replace function public.club_move_allowed(p_from text, p_to text)
returns boolean language sql immutable set search_path = public as $$
  select (p_from, p_to) in (
    ('DRAFT', 'INTEREST'), ('DRAFT', 'CANCELLED'), ('INTEREST', 'GATE_READY'), ('INTEREST', 'CANCELLED'),
    ('GATE_READY', 'INTEREST'), ('GATE_READY', 'CANCELLED'), ('PAYMENT_OPEN', 'CANCELLED'), ('LOCKED', 'ORDERED'),
    ('LOCKED', 'CANCELLED'), ('ORDERED', 'IN_TRANSIT'), ('ORDERED', 'CANCELLED'), ('IN_TRANSIT', 'ARRIVED_HUB'),
    ('ARRIVED_HUB', 'READY'), ('READY', 'COMPLETED'), ('UNDER_TARGET', 'CANCELLED'), ('CANCELLED', 'REFUNDING'),
    ('REFUNDING', 'REFUNDED'));
$$;
revoke all on function public.club_move_allowed(text, text) from public, anon, authenticated;

create or replace function public.admin_save_club_supplier(p_id uuid, p_name text, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  perform public.club_staff(array['admin_super']);
  insert into public.club_suppliers (id, name, notes) values (v_id, btrim(p_name), coalesce(p_notes, ''))
  on conflict (id) do update set name = excluded.name, notes = excluded.notes;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_supplier_saved', 'club_suppliers', v_id, '{}'::jsonb);
  return v_id;
end;
$$;
revoke all on function public.admin_save_club_supplier(uuid, text, text) from public, anon;
grant execute on function public.admin_save_club_supplier(uuid, text, text) to authenticated, service_role;

create or replace function public.admin_save_club_product(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := coalesce(p_id, gen_random_uuid()); v_text text;
begin
  perform public.club_staff(array['admin_super']);
  v_text := lower(coalesce(p_data->>'name', '') || ' ' || coalesce(p_data->>'description', '') || ' ' || coalesce(p_data->>'category', ''));
  if exists (select 1 from public.club_restricted_items t where v_text ~ ('\m' || t.term || 's?\M')) then
    raise exception 'restricted_item' using errcode = '22023';
  end if;
  insert into public.club_products (id, name, description, category, image_url, unit_label, units_per_carton, min_units, max_units, supplier_id, published)
  values (v_id, btrim(p_data->>'name'), coalesce(p_data->>'description', ''), btrim(p_data->>'category'), nullif(p_data->>'image_url', ''),
          coalesce(nullif(p_data->>'unit_label', ''), 'unit'), coalesce((p_data->>'units_per_carton')::integer, 1),
          coalesce((p_data->>'min_units')::integer, 1), coalesce((p_data->>'max_units')::integer, 10),
          (p_data->>'supplier_id')::uuid, coalesce((p_data->>'published')::boolean, false))
  on conflict (id) do update set name = excluded.name, description = excluded.description, category = excluded.category,
    image_url = excluded.image_url, unit_label = excluded.unit_label, units_per_carton = excluded.units_per_carton,
    min_units = excluded.min_units, max_units = excluded.max_units, supplier_id = excluded.supplier_id, published = excluded.published;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_product_saved', 'club_products', v_id, p_data - 'description');
  return v_id;
end;
$$;
revoke all on function public.admin_save_club_product(uuid, jsonb) from public, anon;
grant execute on function public.admin_save_club_product(uuid, jsonb) to authenticated, service_role;

-- Creates a batch, or changes the cost sheet of one that nobody has paid into.
create or replace function public.admin_save_club_batch(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := coalesce(p_id, gen_random_uuid()); v_old public.club_batches; v_price jsonb;
begin
  perform public.club_staff(array['admin_super']);
  select * into v_old from public.club_batches where id = p_id for update;
  if v_old.id is not null and v_old.state not in ('DRAFT', 'INTEREST', 'GATE_READY') then
    raise exception 'batch_locked' using errcode = '22023';
  end if;
  v_price := public.club_price(p_data->'cost', (p_data->>'rate_kobo_per_usd')::integer, coalesce((p_data->>'fx_buffer_pct')::numeric, 5));
  insert into public.club_batches (id, product_id, target_units, gate_multiple, interest_closes_at, window_hours, priority_hours,
      cost, rate_kobo_per_usd, rate_source, fx_buffer_pct, price, supplier_confirmed, delivery_from, delivery_to, show_interest_count)
  values (v_id, (p_data->>'product_id')::uuid, (p_data->>'target_units')::integer, coalesce((p_data->>'gate_multiple')::numeric, 2.5),
      (p_data->>'interest_closes_at')::timestamptz, coalesce((p_data->>'window_hours')::integer, 72), coalesce((p_data->>'priority_hours')::integer, 12),
      p_data->'cost', (p_data->>'rate_kobo_per_usd')::integer, btrim(p_data->>'rate_source'), coalesce((p_data->>'fx_buffer_pct')::numeric, 5),
      v_price, coalesce((p_data->>'supplier_confirmed')::boolean, false), (p_data->>'delivery_from')::date, (p_data->>'delivery_to')::date,
      coalesce((p_data->>'show_interest_count')::boolean, false))
  on conflict (id) do update set target_units = excluded.target_units, gate_multiple = excluded.gate_multiple,
      interest_closes_at = excluded.interest_closes_at, window_hours = excluded.window_hours, priority_hours = excluded.priority_hours,
      cost = excluded.cost, rate_kobo_per_usd = excluded.rate_kobo_per_usd, rate_source = excluded.rate_source,
      rate_at = timezone('utc', now()), fx_buffer_pct = excluded.fx_buffer_pct, price = excluded.price,
      supplier_confirmed = excluded.supplier_confirmed, delivery_from = excluded.delivery_from, delivery_to = excluded.delivery_to,
      show_interest_count = excluded.show_interest_count;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_batch_saved', 'club_batches', v_id,
          jsonb_build_object('old_price', v_old.price->'unit_total_minor', 'new_price', v_price->'unit_total_minor'));
  return v_id;
end;
$$;
revoke all on function public.admin_save_club_batch(uuid, jsonb) from public, anon;
grant execute on function public.admin_save_club_batch(uuid, jsonb) to authenticated, service_role;

create or replace function public.admin_move_club_batch(p_batch uuid, p_to text, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_from text;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  select state into v_from from public.club_batches where id = p_batch for update;
  if v_from is null or not public.club_move_allowed(v_from, p_to) then
    raise exception 'transition_refused' using errcode = '22023';
  end if;
  if p_to in ('CANCELLED', 'REFUNDING', 'REFUNDED') then
    perform public.club_staff(array['admin_super']);
  end if;
  perform public.club_set_state(p_batch, p_to, p_note);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_batch_moved', 'club_batches', p_batch, jsonb_build_object('from', v_from, 'to', p_to));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_move_club_batch(uuid, text, text) from public, anon;
grant execute on function public.admin_move_club_batch(uuid, text, text) to authenticated, service_role;

create or replace function public.admin_list_club_batches()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_money boolean;
begin
  perform public.club_staff();
  v_money := public.has_admin_role(array['admin_super', 'admin_finance']);
  return jsonb_build_object('money', v_money,
    'suppliers', case when v_money then coalesce((select jsonb_agg(to_jsonb(s) order by s.name) from public.club_suppliers s), '[]'::jsonb) else '[]'::jsonb end,
    'products', coalesce((select jsonb_agg(to_jsonb(p) - case when v_money then '' else 'supplier_id' end order by p.name) from public.club_products p), '[]'::jsonb),
    'batches', coalesce((select jsonb_agg(
        case when v_money then to_jsonb(b) else to_jsonb(b) - array['cost', 'price', 'rate_kobo_per_usd', 'rate_source', 'fx_buffer_pct'] end
        || jsonb_build_object('product_name', p.name) order by b.created_at desc)
      from public.club_batches b join public.club_products p on p.id = b.product_id), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_club_batches() from public, anon;
grant execute on function public.admin_list_club_batches() to authenticated, service_role;

-- A demonstration product and batch, seen only by testers.
insert into public.club_products (id, name, description, category, min_units, max_units, demo, published)
values ('c1ab0000-0000-4000-8000-000000000001', 'Demo: LED desk lamp', 'A demonstration shipment. Nothing is sold.', 'Home', 1, 5, true, true)
on conflict (id) do nothing;
insert into public.club_batches (id, product_id, state, target_units, cost, rate_kobo_per_usd, rate_source, price)
values ('c1ab0000-0000-4000-8000-000000000002', 'c1ab0000-0000-4000-8000-000000000001', 'INTEREST', 30,
        '{"product_usd_cents":600,"shipping_usd_cents":150,"duty_usd_cents":100,"handling_usd_cents":50,"local_minor":50000,"fee_minor":100000}',
        150000, 'demo figure',
        public.club_price('{"product_usd_cents":600,"shipping_usd_cents":150,"duty_usd_cents":100,"handling_usd_cents":50,"local_minor":50000,"fee_minor":100000}', 150000, 5))
on conflict (id) do nothing;

notify pgrst, 'reload schema';
