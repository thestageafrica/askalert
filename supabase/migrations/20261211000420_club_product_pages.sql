-- Ivy Club product pages: full details, options with a limit per member, the lines of the price, progress, time left, the arrival
-- steps and a wishlist. Export products can be shown too; nothing on the Export side is sold.
-- Staff saves now keep what was not sent, so an empty call can no longer erase a product.
-- Down: supabase/rollbacks/20261211000420_club_product_pages.down.sql

alter table public.club_products
  add column side text not null default 'import' check (side in ('import', 'export')),
  add column details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object');
alter table public.club_batches
  -- Anything here replaces the same part of the product's details for this shipment.
  add column details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  add column hidden boolean not null default false;

create table public.club_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.club_products (id) on delete cascade,
  size text not null default '' check (length(size) <= 40),
  colour text not null default '' check (length(colour) <= 40),
  max_per_member integer check (max_per_member between 1 and 10000),
  active boolean not null default true,
  position integer not null default 0,
  check (size <> '' or colour <> ''),
  unique (product_id, size, colour)
);
alter table public.club_orders add column variant_id uuid references public.club_variants (id);
create table public.club_wishes (
  user_id uuid not null,
  product_id uuid not null references public.club_products (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, product_id)
);
create index club_wishes_product_idx on public.club_wishes (product_id);
do $$
declare t text;
begin
  foreach t in array array['club_variants', 'club_wishes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

-- Words that promise a price advantage belong to the evidence field, and money wording follows the staged wording switch.
create function public.club_wording_ok(p_text text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_text, '') !~* '(insider pric|retail price|below retail|cheaper than|\d\s*% off|\mescrow|safekeeping|protected funds|release funds|paystack)';
$$;
revoke all on function public.club_wording_ok(text) from public, anon, authenticated;

-- Only known parts, each inside its size. An empty part is left out.
create function public.club_clean_details(p jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare v jsonb := '{}'::jsonb; k text; n integer; t text; a jsonb;
begin
  if p is null then return v; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'details_invalid' using errcode = '22023'; end if;
  for k, n in select * from (values ('about', 6000), ('supplier_country', 60), ('hub_address', 300), ('pickup_hours', 200), ('if_not_filled', 1000), ('if_damaged', 1000)) x(a, b) loop
    t := btrim(coalesce(p ->> k, ''));
    if length(t) > n then raise exception 'details_too_long: %', k using errcode = '22023'; end if;
    if t <> '' then v := v || jsonb_build_object(k, t); end if;
  end loop;
  if jsonb_typeof(p -> 'specs') = 'array' then
    select jsonb_agg(jsonb_build_object('label', left(btrim(x ->> 'label'), 60), 'value', left(btrim(x ->> 'value'), 300)) order by o) into a
      from (select x, o from jsonb_array_elements(p -> 'specs') with ordinality y(x, o) where btrim(coalesce(x ->> 'label', '')) <> '' and btrim(coalesce(x ->> 'value', '')) <> '' order by o limit 30) z;
    if a is not null then v := v || jsonb_build_object('specs', a); end if;
  end if;
  if jsonb_typeof(p -> 'checks') = 'array' then
    select jsonb_agg(left(btrim(x), 200) order by o) into a from (select x, o from jsonb_array_elements_text(p -> 'checks') with ordinality y(x, o) where btrim(x) <> '' order by o limit 15) z;
    if a is not null then v := v || jsonb_build_object('checks', a); end if;
  end if;
  if jsonb_typeof(p -> 'faq') = 'array' then
    select jsonb_agg(jsonb_build_object('q', left(btrim(x ->> 'q'), 200), 'a', left(btrim(x ->> 'a'), 1000)) order by o) into a
      from (select x, o from jsonb_array_elements(p -> 'faq') with ordinality y(x, o) where btrim(coalesce(x ->> 'q', '')) <> '' and btrim(coalesce(x ->> 'a', '')) <> '' order by o limit 15) z;
    if a is not null then v := v || jsonb_build_object('faq', a); end if;
  end if;
  if jsonb_typeof(p -> 'expected') = 'object' then
    select jsonb_object_agg(key, value::date) into a from jsonb_each_text(p -> 'expected') where public.club_milestone_rank(key) is not null and btrim(coalesce(value, '')) <> '';
    if a is not null then v := v || jsonb_build_object('expected', a); end if;
  end if;
  if not public.club_wording_ok(v::text) then raise exception 'wording_refused' using errcode = '22023'; end if;
  return v;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'details_invalid' using errcode = '22023';
end;
$$;
revoke all on function public.club_clean_details(jsonb) from public, anon, authenticated;

-- open, filled, in_transit, arrived, ready, closed or cancelled: the words members and staff use.
create function public.club_stage(p_state text)
returns text language sql immutable set search_path = public as $$
  select case when p_state = 'DRAFT' then 'draft' when p_state in ('INTEREST', 'GATE_READY', 'PAYMENT_OPEN', 'UNDER_TARGET') then 'open' when p_state in ('LOCKED', 'ORDERED') then 'filled'
    when p_state = 'IN_TRANSIT' then 'in_transit' when p_state = 'ARRIVED_HUB' then 'arrived' when p_state = 'READY' then 'ready' when p_state = 'COMPLETED' then 'closed' else 'cancelled' end;
$$;
revoke all on function public.club_stage(text) from public, anon, authenticated;

-- The price of one unit in lines that add up to it exactly, in kobo. AskAlert's service is inside the first line and only its VAT
-- is shown, because commission is not shown to members. The rate is the one the price was worked out with.
create function public.club_price_lines(b public.club_batches)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_rate numeric := b.rate_kobo_per_usd * (1 + b.fx_buffer_pct / 100);
  v_ship integer := floor((b.cost ->> 'shipping_usd_cents')::numeric * v_rate / 100);
  v_duty integer := floor((b.cost ->> 'duty_usd_cents')::numeric * v_rate / 100);
  v_hand integer := floor((b.cost ->> 'handling_usd_cents')::numeric * v_rate / 100) + (b.cost ->> 'local_minor')::integer;
begin
  return jsonb_build_object('unit_minor', (b.price ->> 'unit_minor')::integer - v_ship - v_duty - v_hand, 'shipping_minor', v_ship, 'duties_minor', v_duty,
    'handling_minor', v_hand, 'vat_minor', (b.price ->> 'vat_minor')::integer, 'total_minor', (b.price ->> 'unit_total_minor')::integer,
    'dollar_rate_minor', round(v_rate)::integer, 'rate_date', b.rate_at);
end;
$$;
revoke all on function public.club_price_lines(public.club_batches) from public, anon, authenticated;

-- Units against the target: what is paid once payment opens; before that, interest, and only when staff chose to show it.
create function public.club_progress(b public.club_batches)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_paid boolean := b.state not in ('DRAFT', 'INTEREST', 'GATE_READY'); v_units integer;
begin
  if not v_paid and not b.show_interest_count then return null; end if;
  v_units := case when v_paid then public.club_units(b.id, null, false)
    else (select coalesce(sum(units), 0)::integer from public.club_interest where batch_id = b.id and status = 'active') end;
  return jsonb_build_object('units', v_units, 'target', b.target_units, 'percent', least(100, floor(v_units * 100.0 / b.target_units))::integer, 'paid', v_paid);
end;
$$;
revoke all on function public.club_progress(public.club_batches) from public, anon, authenticated;

create function public.club_deadline(b public.club_batches)
returns jsonb language sql stable set search_path = public as $$
  select case when d.at is null then null else jsonb_build_object('at', d.at, 'for', case b.state when 'PAYMENT_OPEN' then 'payment' else 'interest' end,
    'seconds_left', greatest(0, floor(extract(epoch from d.at - timezone('utc', now()))))::integer) end
    from (select case when b.state = 'PAYMENT_OPEN' then b.window_ends_at when b.state in ('INTEREST', 'GATE_READY') then b.interest_closes_at end as at) d;
$$;
revoke all on function public.club_deadline(public.club_batches) from public, anon, authenticated;

-- All seven steps, finished or not, with the date each happened or is expected.
create function public.club_timeline(b public.club_batches)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_agg(jsonb_build_object('step', s.step, 'state', case when m.created_at is not null then 'done'
      when s.n = (select coalesce(max(public.club_milestone_rank(milestone)), 0) + 1 from public.club_milestones where batch_id = b.id) and b.state in ('LOCKED', 'ORDERED', 'IN_TRANSIT', 'ARRIVED_HUB') then 'next' else 'later' end,
      'at', m.created_at, 'expected', coalesce(b.details, '{}') -> 'expected' ->> s.step, 'note', coalesce(m.note, '')) order by s.n)
    from unnest(array['ordered', 'warehouse', 'consolidated', 'shipped', 'customs', 'arrived_hub', 'ready_for_pickup']) with ordinality s(step, n)
    left join public.club_milestones m on m.batch_id = b.id and m.milestone = s.step;
$$;
revoke all on function public.club_timeline(public.club_batches) from public, anon, authenticated;

create function public.club_pictures(p_product uuid, p_batch uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(public.club_images_json('batch', p_batch), '[]'::jsonb) || public.club_images_json('product', p_product);
$$;
revoke all on function public.club_pictures(uuid, uuid) from public, anon, authenticated;

create function public.club_can_see(p public.club_products, b public.club_batches, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p.published and (not p.demo or exists (select 1 from public.club_testers where user_id = p_user))
     and (b.id is null or (b.state <> 'DRAFT' and not b.hidden) or exists (select 1 from public.club_orders where batch_id = b.id and user_id = p_user and status <> 'released'));
$$;
revoke all on function public.club_can_see(public.club_products, public.club_batches, uuid) from public, anon, authenticated;

create function public.club_item_json(p public.club_products, b public.club_batches, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return jsonb_build_object('product_id', p.id, 'batch_id', b.id, 'side', p.side, 'name', p.name, 'description', p.description, 'category', p.category, 'demo', p.demo,
    'unit_label', p.unit_label, 'units_per_carton', p.units_per_carton, 'min_units', p.min_units, 'max_units', public.club_unit_limit(p_user, p.id),
    'details', (p.details || coalesce(b.details, '{}'::jsonb)) - 'expected', 'images', public.club_pictures(p.id, b.id),
    'variants', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'size', v.size, 'colour', v.colour, 'max_per_member', v.max_per_member) order by v.position, v.size, v.colour)
                            from public.club_variants v where v.product_id = p.id and v.active), '[]'::jsonb),
    'wished', exists (select 1 from public.club_wishes where user_id = p_user and product_id = p.id),
    'pickup_info', (select pickup_info from public.club_settings where side = p.side))
    || case when b.id is null then '{}'::jsonb else jsonb_build_object('state', b.state, 'stage', public.club_stage(b.state), 'price', public.club_price_lines(b),
      'progress', public.club_progress(b), 'deadline', public.club_deadline(b), 'timeline', public.club_timeline(b), 'delivery_from', b.delivery_from, 'delivery_to', b.delivery_to,
      'mine', (select jsonb_build_object('units', i.units, 'ceiling_minor', i.ceiling_minor) from public.club_interest i where i.batch_id = b.id and i.user_id = p_user and i.status = 'active')) end;
end;
$$;
revoke all on function public.club_item_json(public.club_products, public.club_batches, uuid) from public, anon, authenticated;

-- One product page, by shipment or by product. A product opens its newest open shipment, if it has one.
create function public.club_item(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b public.club_batches; p public.club_products; v_uid uuid;
begin
  select * into b from public.club_batches where id = p_id;
  select * into p from public.club_products where id = coalesce(b.product_id, p_id);
  v_uid := public.club_caller(coalesce(p.side, 'import'));
  if b.id is null then
    select x.* into b from public.club_batches x where x.product_id = p.id and not x.hidden and x.state in ('INTEREST', 'GATE_READY', 'PAYMENT_OPEN') order by x.created_at desc limit 1;
  end if;
  if p.id is null or not public.club_can_see(p, b, v_uid) then raise exception 'item_not_found' using errcode = '22023'; end if;
  return public.club_item_json(p, b, v_uid);
end;
$$;
revoke all on function public.club_item(uuid) from public, anon;
grant execute on function public.club_item(uuid) to authenticated;

create or replace function public.club_batch_card(b public.club_batches, p_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'product_id', p.id, 'state', b.state, 'stage', public.club_stage(b.state), 'name', p.name, 'description', p.description, 'category', p.category,
    'cover', public.club_pictures(p.id, b.id) -> 0, 'unit_label', p.unit_label, 'units_per_carton', p.units_per_carton, 'demo', p.demo,
    'min_units', p.min_units, 'max_units', public.club_unit_limit(p_user, p.id),
    'unit_minor', (b.price->>'unit_minor')::integer, 'vat_minor', (b.price->>'vat_minor')::integer, 'unit_total_minor', (b.price->>'unit_total_minor')::integer,
    'progress', public.club_progress(b), 'deadline', public.club_deadline(b), 'delivery_from', b.delivery_from, 'delivery_to', b.delivery_to,
    'interested', case when b.show_interest_count then (select count(*) from public.club_interest i where i.batch_id = b.id and i.status = 'active') end,
    'wished', exists (select 1 from public.club_wishes w where w.user_id = p_user and w.product_id = p.id),
    'mine', (select jsonb_build_object('units', i.units, 'ceiling_minor', i.ceiling_minor) from public.club_interest i
              where i.batch_id = b.id and i.user_id = p_user and i.status = 'active'))
    from public.club_products p where p.id = b.product_id;
$$;

create or replace function public.club_list_open()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  return jsonb_build_object(
    'batches', coalesce((select jsonb_agg(public.club_batch_card(b, v_uid) order by b.state = 'PAYMENT_OPEN' desc, b.created_at desc)
      from public.club_batches b join public.club_products p on p.id = b.product_id
     where p.side = 'import' and not b.hidden and b.state in ('INTEREST', 'GATE_READY', 'PAYMENT_OPEN') and public.club_can_see(p, b, v_uid)), '[]'::jsonb),
    -- Saved products with no open shipment now.
    'wishes', coalesce((select jsonb_agg(jsonb_build_object('product_id', p.id, 'name', p.name, 'cover', public.club_pictures(p.id, null) -> 0) order by w.created_at desc)
      from public.club_wishes w join public.club_products p on p.id = w.product_id
     where w.user_id = v_uid and p.side = 'import' and p.published and not exists (select 1 from public.club_batches b where b.product_id = p.id and not b.hidden and b.state in ('INTEREST', 'GATE_READY', 'PAYMENT_OPEN'))), '[]'::jsonb),
    'watching', exists (select 1 from public.club_watchers where user_id = v_uid),
    'business', (select jsonb_build_object('business_name', business_name, 'cac_number', cac_number, 'verified', verified)
       from public.club_business where user_id = v_uid));
end;
$$;

-- Products AskAlert plans to export. Nothing here has a price or can be bought.
create function public.club_export_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('export');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('product_id', p.id, 'name', p.name, 'description', p.description, 'category', p.category, 'cover', public.club_pictures(p.id, null) -> 0,
      'wished', exists (select 1 from public.club_wishes w where w.user_id = v_uid and w.product_id = p.id)) order by p.created_at desc)
    from public.club_products p where p.side = 'export' and public.club_can_see(p, null, v_uid)), '[]'::jsonb);
end;
$$;
revoke all on function public.club_export_list() from public, anon;
grant execute on function public.club_export_list() to authenticated;

create function public.club_wish(p_product uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.club_products; v_uid uuid;
begin
  select * into p from public.club_products where id = p_product;
  v_uid := public.club_caller(coalesce(p.side, 'import'));
  if coalesce(p_on, false) then
    if p.id is null or not public.club_can_see(p, null, v_uid) then raise exception 'item_not_found' using errcode = '22023'; end if;
    insert into public.club_wishes (user_id, product_id) values (v_uid, p.id) on conflict do nothing;
  else
    delete from public.club_wishes where user_id = v_uid and product_id = p_product;
  end if;
  return jsonb_build_object('ok', true, 'wished', coalesce(p_on, false));
end;
$$;
revoke all on function public.club_wish(uuid, boolean) from public, anon;
grant execute on function public.club_wish(uuid, boolean) to authenticated;

-- Checkout learns the option chosen and its limit per member. The next batch keeps this one's details.
do $do$
declare v_def text; c record;
begin
  v_def := replace(pg_get_functiondef('public.club_checkout(uuid,integer,text)'::regprocedure), chr(13), '');
  for c in select * from (values
    ('p_terms_version text)', 'p_terms_version text, p_variant uuid DEFAULT NULL::uuid)'),
    ('timestamptz := timezone(''utc'', now()) + interval ''10 minutes''; v_label text;', 'timestamptz := timezone(''utc'', now()) + interval ''10 minutes''; v_label text; va public.club_variants;'),
    ('  -- Asking again gives up', $x$  if p_variant is not null then
    select * into va from public.club_variants where id = p_variant and product_id = p.id and active;
  end if;
  if va.id is null and (p_variant is not null or exists (select 1 from public.club_variants where product_id = p.id and active)) then
    raise exception 'variant_required' using errcode = '22023';
  end if;
  -- Asking again gives up$x$),
    ('  if public.club_units(b.id) + p_units > b.target_units then', $x$  if va.max_per_member is not null and p_units + (select coalesce(sum(units), 0) from public.club_orders
       where batch_id = b.id and user_id = v_uid and variant_id = va.id and status in ('paid', 'collected')) > va.max_per_member then
    raise exception 'variant_limit' using errcode = '22023';
  end if;
  if public.club_units(b.id) + p_units > b.target_units then$x$),
    ('v_label := ''Ivy Club order: '' || p.name ||', 'p.name := p.name || coalesce('' ('' || concat_ws('', '', nullif(va.size, ''''), nullif(va.colour, '''')) || '')'', '''');
  v_label := ''Ivy Club order: '' || p.name ||'),
    ('terms_version, payment_id, reserved_until)', 'terms_version, payment_id, reserved_until, variant_id)'),
    ('p_terms_version, v_payment, v_until)', 'p_terms_version, v_payment, v_until, va.id)')
  ) as x(was, becomes) loop
    if position(c.was in v_def) = 0 then raise exception 'club_checkout did not match: %', c.was; end if;
    v_def := replace(v_def, c.was, replace(c.becomes, chr(13), ''));
  end loop;
  drop function public.club_checkout(uuid, integer, text);
  execute v_def;
  v_def := replace(pg_get_functiondef('public.club_lock(uuid)'::regprocedure), chr(13), '');
  if position('b.price, b.show_interest_count)' in v_def) = 0 then raise exception 'club_lock did not match'; end if;
  execute replace(replace(v_def, 'price, show_interest_count)', 'price, show_interest_count, details)'), 'b.price, b.show_interest_count)', 'b.price, b.show_interest_count, b.details - ''expected'')');
  -- The closing time members see is the closing time.
  v_def := replace(pg_get_functiondef('public.club_set_interest(uuid,integer,integer)'::regprocedure), chr(13), '');
  if position('or b.state not in (''INTEREST'', ''GATE_READY'') then' in v_def) = 0 then raise exception 'club_set_interest did not match'; end if;
  execute replace(v_def, 'or b.state not in (''INTEREST'', ''GATE_READY'') then', 'or b.hidden or (p_units <> 0 and b.interest_closes_at <= timezone(''utc'', now())) or b.state not in (''INTEREST'', ''GATE_READY'') then');
end $do$;
revoke all on function public.club_checkout(uuid, integer, text, uuid) from public, anon;
grant execute on function public.club_checkout(uuid, integer, text, uuid) to authenticated, service_role;

create or replace function public.club_my_orders()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'batch_id', o.batch_id, 'product_id', p.id, 'name', p.name, 'units', o.units,
      'option', nullif(concat_ws(', ', nullif(v.size, ''), nullif(v.colour, '')), ''), 'cover', public.club_pictures(p.id, b.id) -> 0,
      'total_minor', o.total_minor, 'status', case when o.status = 'reserved' and o.reserved_until <= timezone('utc', now()) then 'released' else o.status end,
      'payment_id', o.payment_id, 'batch_state', b.state, 'terms_version', o.terms_version, 'timeline', public.club_timeline(b), 'ordered_at', o.created_at) order by o.created_at desc)
    from public.club_orders o join public.club_batches b on b.id = o.batch_id join public.club_products p on p.id = b.product_id left join public.club_variants v on v.id = o.variant_id
   where o.user_id = v_uid), '[]'::jsonb);
end;
$$;

-- Staff: a product. Super admin and operations. Only the parts sent are changed; the supplier is a super admin's.
create or replace function public.admin_save_club_product(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := coalesce(p_id, gen_random_uuid()); o public.club_products; n public.club_products; v_text text; r record; v_keep uuid[] := '{}'; v_one uuid; v_super boolean;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  v_super := public.has_admin_role(array['admin_super']);
  select * into o from public.club_products where id = p_id for update;
  if p_id is not null and o.id is null then raise exception 'item_not_found' using errcode = '22023'; end if;
  n := o;
  n.name := btrim(coalesce(p_data ->> 'name', o.name)); n.description := btrim(coalesce(p_data ->> 'description', o.description, '')); n.category := btrim(coalesce(p_data ->> 'category', o.category));
  n.unit_label := coalesce(nullif(btrim(p_data ->> 'unit_label'), ''), o.unit_label, 'unit'); n.units_per_carton := coalesce((p_data ->> 'units_per_carton')::integer, o.units_per_carton, 1);
  n.min_units := coalesce((p_data ->> 'min_units')::integer, o.min_units, 1); n.max_units := coalesce((p_data ->> 'max_units')::integer, o.max_units, 10);
  n.supplier_id := case when v_super and p_data ? 'supplier_id' then nullif(p_data ->> 'supplier_id', '')::uuid else o.supplier_id end;
  n.published := coalesce((p_data ->> 'published')::boolean, o.published, false); n.side := coalesce(o.side, p_data ->> 'side', 'import');
  n.details := case when p_data ? 'details' then public.club_clean_details(p_data -> 'details') else coalesce(o.details, '{}'::jsonb) end;
  v_text := lower(concat_ws(' ', n.name, n.description, n.category, n.details ->> 'about'));
  if exists (select 1 from public.club_restricted_items t where v_text ~ ('\m' || t.term || 's?\M')) then
    raise exception 'restricted_item' using errcode = '22023';
  end if;
  if not public.club_wording_ok(v_text) then raise exception 'wording_refused' using errcode = '22023'; end if;
  begin
    insert into public.club_products (id, name, description, category, unit_label, units_per_carton, min_units, max_units, supplier_id, published, side, details)
    values (v_id, n.name, n.description, n.category, n.unit_label, n.units_per_carton, n.min_units, n.max_units, n.supplier_id, n.published, n.side, n.details)
    on conflict (id) do update set name = excluded.name, description = excluded.description, category = excluded.category, unit_label = excluded.unit_label,
      units_per_carton = excluded.units_per_carton, min_units = excluded.min_units, max_units = excluded.max_units, supplier_id = excluded.supplier_id,
      published = excluded.published, details = excluded.details;
  exception when check_violation or not_null_violation then
    raise exception 'product_invalid' using errcode = '22023';
  end;
  if jsonb_typeof(p_data -> 'variants') = 'array' then
    if jsonb_array_length(p_data -> 'variants') > 40 then raise exception 'variants_invalid' using errcode = '22023'; end if;
    for r in select x.value as v, x.ordinality as i from jsonb_array_elements(p_data -> 'variants') with ordinality x loop
      begin
        insert into public.club_variants (product_id, size, colour, max_per_member, position)
        values (v_id, btrim(coalesce(r.v ->> 'size', '')), btrim(coalesce(r.v ->> 'colour', '')), (r.v ->> 'max_per_member')::integer, r.i)
        on conflict (product_id, size, colour) do update set max_per_member = excluded.max_per_member, position = excluded.position, active = true returning id into v_one;
      exception when check_violation then raise exception 'variants_invalid' using errcode = '22023';
      end;
      v_keep := v_keep || v_one;
    end loop;
    -- An option somebody ordered stays on record, switched off.
    update public.club_variants set active = false where product_id = v_id and id <> all (v_keep);
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_product_saved', 'club_products', v_id, jsonb_build_object('parts', (select jsonb_agg(k) from jsonb_object_keys(p_data) k)));
  if coalesce(o.published, false) <> n.published then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, case when n.published then 'club_product_published' else 'club_product_unpublished' end, 'club_products', v_id, '{}'::jsonb);
  end if;
  return v_id;
end;
$$;

-- Staff: a shipment. Operations change its words, dates and target; a super admin alone sets the cost sheet, rate and price.
create or replace function public.admin_save_club_batch(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := coalesce(p_id, gen_random_uuid()); o public.club_batches; v_price jsonb; v_money boolean; v_early boolean; r record; v_was integer; v_now integer;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  select * into o from public.club_batches where id = p_id for update;
  if p_id is not null and o.id is null then raise exception 'batch_not_found' using errcode = '22023'; end if;
  v_money := o.id is null or p_data ?| array['cost', 'rate_kobo_per_usd', 'rate_source', 'fx_buffer_pct'];
  if v_money then perform public.club_staff(array['admin_super']); end if;
  v_early := o.id is null or o.state in ('DRAFT', 'INTEREST', 'GATE_READY');
  if not v_early and (v_money or p_data ?| array['target_units', 'gate_multiple', 'interest_closes_at', 'window_hours', 'priority_hours', 'supplier_confirmed']) then
    raise exception 'batch_locked' using errcode = '22023';
  end if;
  if o.state in ('COMPLETED', 'CANCELLED', 'REFUNDING', 'REFUNDED') then raise exception 'batch_locked' using errcode = '22023'; end if;
  v_price := case when v_money then public.club_price(coalesce(p_data -> 'cost', o.cost), coalesce((p_data ->> 'rate_kobo_per_usd')::integer, o.rate_kobo_per_usd), coalesce((p_data ->> 'fx_buffer_pct')::numeric, o.fx_buffer_pct, 5)) else o.price end;
  begin
    insert into public.club_batches (id, product_id, target_units, gate_multiple, interest_closes_at, window_hours, priority_hours,
        cost, rate_kobo_per_usd, rate_source, rate_at, fx_buffer_pct, price, supplier_confirmed, delivery_from, delivery_to, show_interest_count, details)
    values (v_id, coalesce(o.product_id, (p_data ->> 'product_id')::uuid), coalesce((p_data ->> 'target_units')::integer, o.target_units), coalesce((p_data ->> 'gate_multiple')::numeric, o.gate_multiple, 2.5),
        case when p_data ? 'interest_closes_at' then nullif(p_data ->> 'interest_closes_at', '')::timestamptz else o.interest_closes_at end,
        coalesce((p_data ->> 'window_hours')::integer, o.window_hours, 72), coalesce((p_data ->> 'priority_hours')::integer, o.priority_hours, 12),
        coalesce(p_data -> 'cost', o.cost), coalesce((p_data ->> 'rate_kobo_per_usd')::integer, o.rate_kobo_per_usd), coalesce(nullif(btrim(p_data ->> 'rate_source'), ''), o.rate_source),
        case when v_money then timezone('utc', now()) else o.rate_at end, coalesce((p_data ->> 'fx_buffer_pct')::numeric, o.fx_buffer_pct, 5), v_price,
        coalesce((p_data ->> 'supplier_confirmed')::boolean, o.supplier_confirmed, false),
        case when p_data ? 'delivery_from' then nullif(p_data ->> 'delivery_from', '')::date else o.delivery_from end,
        case when p_data ? 'delivery_to' then nullif(p_data ->> 'delivery_to', '')::date else o.delivery_to end,
        coalesce((p_data ->> 'show_interest_count')::boolean, o.show_interest_count, false),
        case when p_data ? 'details' then public.club_clean_details(p_data -> 'details') else coalesce(o.details, '{}'::jsonb) end)
    on conflict (id) do update set target_units = excluded.target_units, gate_multiple = excluded.gate_multiple, interest_closes_at = excluded.interest_closes_at,
        window_hours = excluded.window_hours, priority_hours = excluded.priority_hours, cost = excluded.cost, rate_kobo_per_usd = excluded.rate_kobo_per_usd,
        rate_source = excluded.rate_source, rate_at = excluded.rate_at, fx_buffer_pct = excluded.fx_buffer_pct, price = excluded.price,
        supplier_confirmed = excluded.supplier_confirmed, delivery_from = excluded.delivery_from, delivery_to = excluded.delivery_to,
        show_interest_count = excluded.show_interest_count, details = excluded.details;
  exception when check_violation or not_null_violation or foreign_key_violation then
    raise exception 'batch_invalid' using errcode = '22023';
  end;
  if exists (select 1 from public.club_batches b join public.club_products p on p.id = b.product_id where b.id = v_id and p.side <> 'import') then
    raise exception 'export_not_sold' using errcode = '22023';
  end if;
  v_was := (o.price ->> 'unit_total_minor')::integer; v_now := (v_price ->> 'unit_total_minor')::integer;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when v_was is distinct from v_now then 'club_price_changed' else 'club_batch_saved' end, 'club_batches', v_id, jsonb_build_object('old_price', v_was, 'new_price', v_now));
  if v_was is distinct from v_now and o.state in ('INTEREST', 'GATE_READY') then
    for r in select user_id from public.club_interest where batch_id = v_id and status = 'active' loop
      perform public.club_tell(r.user_id, 'import', 'Price updated', 'The price of a shipment you follow changed. Open it to see the new price.', 'club.price:' || v_id::text || ':' || v_now::text || ':' || r.user_id::text);
    end loop;
  end if;
  return v_id;
end;
$$;

notify pgrst, 'reload schema';
