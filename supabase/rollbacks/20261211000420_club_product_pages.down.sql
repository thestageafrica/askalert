-- Down for 20261211000420_club_product_pages.sql
drop function if exists public.club_checkout(uuid, integer, text, uuid);
create or replace function public.club_checkout(p_batch uuid, p_units integer, p_terms_version text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.club_caller('import');
  b public.club_batches; p public.club_products; r public.rate_settings;
  v_order uuid := gen_random_uuid(); v_payment uuid; v_net integer; v_vat integer; v_total integer;
  v_until timestamptz := timezone('utc', now()) + interval '10 minutes'; v_label text;
begin
  select * into b from public.club_batches where id = p_batch for update;
  select * into p from public.club_products where id = b.product_id;
  if not public.feature_on('club_payments')
     or not coalesce((select sandbox from public.payment_provider_settings where id = 'default'), false) then
    raise exception 'payments_closed' using errcode = '42501';
  end if;
  if b.id is null or b.state <> 'PAYMENT_OPEN' or b.window_ends_at <= timezone('utc', now()) or not p.published
     or (p.demo and not exists (select 1 from public.club_testers where user_id = v_uid)) then
    raise exception 'window_closed' using errcode = '22023';
  end if;
  if p_terms_version is distinct from 'preorder-v1' then
    raise exception 'terms_required' using errcode = '22023';
  end if;
  if timezone('utc', now()) < b.window_opened_at + make_interval(hours => b.priority_hours)
     and not exists (select 1 from public.club_interest where batch_id = b.id and user_id = v_uid and status = 'active')
     and not exists (select 1 from public.club_members where user_id = v_uid and side = 'import' and level = 'ivy') then
    raise exception 'priority_only' using errcode = '22023';
  end if;
  -- Asking again gives up the earlier hold on a place.
  update public.payments set status = 'cancelled', cancelled_at = timezone('utc', now())
   where status = 'pending_payment' and id in (select payment_id from public.club_orders where batch_id = b.id and user_id = v_uid and status = 'reserved');
  update public.club_orders set status = 'released' where batch_id = b.id and user_id = v_uid and status = 'reserved';
  if p_units < p.min_units or public.club_units(b.id, v_uid) + p_units > least(public.club_unit_limit(v_uid, p.id), b.target_units) then
    raise exception 'units_invalid' using errcode = '22023';
  end if;
  if public.club_units(b.id) + p_units > b.target_units then
    raise exception 'sold_out' using errcode = '22023';
  end if;
  r := public.get_active_rate_settings();
  v_net := (b.price->>'unit_minor')::integer * p_units;
  v_vat := (b.price->>'vat_minor')::integer * p_units;
  v_total := v_net + v_vat;
  v_label := 'Ivy Club order: ' || p.name || ' × ' || p_units;
  insert into public.payments (buyer_user_id, provider, purpose, amount_minor, currency, status, description, pay_number,
    breakdown_snapshot, expires_at, net_minor, gross_minor, vat_minor, meta, rates_snapshot)
  values (v_uid, 'flutterwave', 'club_order', v_total, 'NGN', 'pending_payment', v_label, public.get_next_pay_number(),
    jsonb_build_object('purpose', 'club_order', 'mode', 'buyer',
      'line_items', jsonb_build_array(jsonb_build_object('label', p.name, 'unit_minor', (b.price->>'unit_minor')::integer, 'quantity', p_units, 'total_minor', v_net)),
      'subtotal_minor', v_net, 'discount_minor', 0, 'vat_enabled', v_vat > 0, 'vat_pct', r.vat_pct, 'vat_inclusive', r.prices_include_vat,
      'vat_minor', v_vat, 'net_minor', v_net, 'staged_fee_minor', 0, 'total_minor', v_total, 'currency', 'NGN', 'rates_id', r.id,
      'for_label', 'AskAlert is the seller. Pre-order terms preorder-v1.'
        || coalesce(' Expected ' || to_char(b.delivery_from, 'FMDD Mon') || ' to ' || to_char(b.delivery_to, 'FMDD Mon YYYY') || '.', ''),
      'billed_to_label', coalesce((select business_name from public.club_business where user_id = v_uid), 'Your AskAlert account'),
      'computed_at', timezone('utc', now())),
    v_until, v_net, v_total, v_vat,
    jsonb_build_object('purpose', 'club_order', 'mode', 'buyer', 'order_id', v_order, 'terms_version', p_terms_version), row_to_json(r)::jsonb)
  returning id into v_payment;
  insert into public.club_orders (id, batch_id, user_id, units, unit_minor, total_minor, terms_version, payment_id, reserved_until)
  values (v_order, b.id, v_uid, p_units, (b.price->>'unit_total_minor')::integer, v_total, p_terms_version, v_payment, v_until);
  return jsonb_build_object('ok', true, 'order_id', v_order, 'payment_id', v_payment, 'total_minor', v_total, 'reserved_until', v_until);
end;
$$;
revoke all on function public.club_checkout(uuid, integer, text) from public, anon;
grant execute on function public.club_checkout(uuid, integer, text) to authenticated, service_role;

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

create or replace function public.club_my_orders()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'batch_id', o.batch_id, 'name', p.name, 'units', o.units,
      'total_minor', o.total_minor, 'status', case when o.status = 'reserved' and o.reserved_until <= timezone('utc', now()) then 'released' else o.status end,
      'payment_id', o.payment_id, 'batch_state', b.state, 'terms_version', o.terms_version) order by o.created_at desc)
    from public.club_orders o join public.club_batches b on b.id = o.batch_id join public.club_products p on p.id = b.product_id
   where o.user_id = v_uid), '[]'::jsonb);
end;
$$;
revoke all on function public.club_my_orders() from public, anon;
grant execute on function public.club_my_orders() to authenticated, service_role;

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

do $do$
declare v_def text;
begin
  v_def := replace(pg_get_functiondef('public.club_lock(uuid)'::regprocedure), chr(13), '');
  if position('b.show_interest_count, b.details - ''expected'')' in v_def) = 0 then raise exception 'club_lock did not match'; end if;
  execute replace(replace(v_def, 'price, show_interest_count, details)', 'price, show_interest_count)'), 'b.show_interest_count, b.details - ''expected'')', 'b.show_interest_count)');
  v_def := replace(pg_get_functiondef('public.club_set_interest(uuid,integer,integer)'::regprocedure), chr(13), '');
  if position('or b.hidden or (p_units <> 0 and b.interest_closes_at <= timezone(''utc'', now())) ' in v_def) = 0 then raise exception 'club_set_interest did not match'; end if;
  execute replace(v_def, 'or b.hidden or (p_units <> 0 and b.interest_closes_at <= timezone(''utc'', now())) ', '');
end $do$;
drop function if exists public.club_wish(uuid, boolean);
drop function if exists public.club_export_list();
drop function if exists public.club_item(uuid);
drop function if exists public.club_item_json(public.club_products, public.club_batches, uuid);
drop function if exists public.club_can_see(public.club_products, public.club_batches, uuid);
drop function if exists public.club_pictures(uuid, uuid);
drop function if exists public.club_timeline(public.club_batches);
drop function if exists public.club_deadline(public.club_batches);
drop function if exists public.club_progress(public.club_batches);
drop function if exists public.club_price_lines(public.club_batches);
drop function if exists public.club_stage(text);
drop function if exists public.club_clean_details(jsonb);
drop function if exists public.club_wording_ok(text);
drop table if exists public.club_wishes;
alter table public.club_orders drop column if exists variant_id;
drop table if exists public.club_variants;
alter table public.club_batches drop column if exists details, drop column if exists hidden;
-- Export products did not exist before this; without the side they would show as Import.
update public.club_products set published = false where side = 'export';
alter table public.club_products drop column if exists details, drop column if exists side;

notify pgrst, 'reload schema';
