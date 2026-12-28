-- Staff tools for the Ivy Club: publish and unpublish, duplicate, preview, one screen's worth of a product, order and member lists
-- with filters and an export, and a notice to members at each change of status.
-- Down: supabase/rollbacks/20261211000423_club_staff_tools.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('club_export_rows', 2000, 100, 20000, 'club', 'count', 'Most rows in one Ivy Club export')
on conflict (key) do nothing;

create function public.club_tell_batch(p_user uuid, p_batch uuid, p_title text, p_body text, p_dedupe text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(p_user::text, 'buyer', 'club.notice', jsonb_build_object('title', p_title, 'body', p_body), '/app/club/item/?id=' || p_batch::text, p_dedupe);
exception when others then
  perform public.ops_alert('club_tell_batch', sqlstate);
end;
$$;
revoke all on function public.club_tell_batch(uuid, uuid, text, text, text) from public, anon, authenticated;

-- One notice for each change of status, to the people it matters to: once each, in the app and by push.
create function public.club_status_notice()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record; v_name text := (select name from public.club_products where id = new.product_id); v_body text;
begin
  if new.state = old.state then return new; end if;
  if new.state = 'INTEREST' and old.state = 'DRAFT' and not new.hidden then
    for r in select user_id from public.club_watchers union select user_id from public.club_wishes where product_id = new.product_id loop
      perform public.club_tell_batch(r.user_id, new.id, 'A new shipment is open', v_name || ' is open for interest.', 'club.state:' || new.id::text || ':open:' || r.user_id::text);
    end loop;
    return new;
  end if;
  v_body := case new.state when 'LOCKED' then v_name || ' is full. We order it next.' when 'ORDERED' then v_name || ' was ordered from the supplier.' when 'IN_TRANSIT' then v_name || ' is on its way.'
    when 'ARRIVED_HUB' then v_name || ' arrived at the Lagos hub.' when 'READY' then v_name || ' is ready for pickup. Your code is on your order.' when 'COMPLETED' then 'Everyone has collected ' || v_name || '.'
    when 'CANCELLED' then v_name || ' was cancelled. If you paid, your payment is being returned.' end;
  if v_body is null then return new; end if;
  for r in select user_id from public.club_orders where batch_id = new.id and status in ('paid', 'collected', 'refund_due', 'refunded')
           union select user_id from public.club_interest where batch_id = new.id and status = 'active' and new.state = 'CANCELLED' loop
    perform public.club_tell_batch(r.user_id, new.id, case new.state when 'CANCELLED' then 'Shipment cancelled' when 'COMPLETED' then 'Shipment closed' when 'READY' then 'Ready for pickup' else 'Shipment update' end,
      v_body, 'club.state:' || new.id::text || ':' || new.state || ':' || r.user_id::text);
  end loop;
  return new;
end;
$$;
revoke all on function public.club_status_notice() from public, anon, authenticated;
create trigger club_status_notice after update of state on public.club_batches for each row execute function public.club_status_notice();

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    -- The change of status sends the notice now, so these would be a second one.
    ('public.admin_add_club_milestone(uuid,text,text,date,date)', $x$where batch_id = p_batch and status = 'paid' loop$x$, $x$where batch_id = p_batch and status = 'paid' and v_to is null loop$x$),
    ('public.admin_close_club_window(uuid,text,text)', $x$status in ('paid', 'refund_due') loop$x$, $x$status in ('paid', 'refund_due') and p_rule = 'extend' loop$x$),
    ('public.admin_open_club_window(uuid)', $x$union select user_id from public.club_watchers loop$x$, $x$union select user_id from public.club_watchers union select user_id from public.club_wishes where product_id = b.product_id loop$x$),
    -- Shipment steps go through admin_add_club_milestone: moving straight to READY left members without a pickup code.
    ('public.admin_move_club_batch(uuid,text,text)', $x$if v_from is null or not public.club_move_allowed(v_from, p_to) then$x$,
      $x$if v_from is null or not public.club_move_allowed(v_from, p_to) or p_to in ('ORDERED', 'IN_TRANSIT', 'ARRIVED_HUB', 'READY') then$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, replace(c.becomes, chr(13), ''));
  end loop;
end $do$;

create function public.admin_publish_club_batch(p_batch uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.club_batches;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  select * into b from public.club_batches where id = p_batch for update;
  if b.id is null then raise exception 'batch_not_found' using errcode = '22023'; end if;
  if coalesce(p_on, false) then
    if not (select published from public.club_products where id = b.product_id) then raise exception 'product_not_published' using errcode = '22023'; end if;
    update public.club_batches set hidden = false where id = b.id;
    if b.state = 'DRAFT' then perform public.club_set_state(b.id, 'INTEREST', 'published'); end if;
  else
    if b.state = 'PAYMENT_OPEN' then raise exception 'window_still_open' using errcode = '22023'; end if;
    update public.club_batches set hidden = true where id = b.id;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when p_on then 'club_batch_published' else 'club_batch_unpublished' end, 'club_batches', b.id, jsonb_build_object('state', b.state));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_publish_club_batch(uuid, boolean) from public, anon;
grant execute on function public.admin_publish_club_batch(uuid, boolean) to authenticated;

-- A copy to edit: a shipment as a draft with the same price and no dates, or a product, unpublished and without its pictures.
create function public.admin_duplicate_club(p_kind text, p_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := gen_random_uuid(); v_found boolean;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  if p_kind = 'batch' then
    insert into public.club_batches (id, product_id, target_units, gate_multiple, window_hours, priority_hours, cost, rate_kobo_per_usd, rate_source, rate_at, fx_buffer_pct, price, show_interest_count, details)
    select v_id, product_id, target_units, gate_multiple, window_hours, priority_hours, cost, rate_kobo_per_usd, rate_source, rate_at, fx_buffer_pct, price, show_interest_count, details - 'expected'
      from public.club_batches where id = p_id;
    v_found := found;
  elsif p_kind = 'product' then
    insert into public.club_products (id, name, description, category, unit_label, units_per_carton, min_units, max_units, supplier_id, side, details)
    select v_id, left('Copy of ' || name, 120), description, category, unit_label, units_per_carton, min_units, max_units, supplier_id, side, details from public.club_products where id = p_id;
    v_found := found;
    insert into public.club_variants (product_id, size, colour, max_per_member, position) select v_id, size, colour, max_per_member, position from public.club_variants where product_id = p_id and active;
  end if;
  if not coalesce(v_found, false) then raise exception 'item_not_found' using errcode = '22023'; end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_duplicated', case p_kind when 'batch' then 'club_batches' else 'club_products' end, v_id, jsonb_build_object('from', p_id));
  return v_id;
end;
$$;
revoke all on function public.admin_duplicate_club(text, uuid) from public, anon;
grant execute on function public.admin_duplicate_club(text, uuid) to authenticated;

-- What a member would see, published or not.
create function public.admin_club_preview(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b public.club_batches; p public.club_products;
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  select * into b from public.club_batches where id = p_id;
  select * into p from public.club_products where id = coalesce(b.product_id, p_id);
  if p.id is null then raise exception 'item_not_found' using errcode = '22023'; end if;
  return public.club_item_json(p, b, auth.uid());
end;
$$;
revoke all on function public.admin_club_preview(uuid) from public, anon;
grant execute on function public.admin_club_preview(uuid) to authenticated;

-- Everything the product form needs.
create function public.admin_club_editor(p_product uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p public.club_products; v_super boolean;
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  v_super := public.has_admin_role(array['admin_super']);
  select * into p from public.club_products where id = p_product;
  if p.id is null then raise exception 'item_not_found' using errcode = '22023'; end if;
  return jsonb_build_object('product', to_jsonb(p) - array['image_url'] - case when v_super then '' else 'supplier_id' end,
    'images', public.club_images_json('product', p.id, true),
    'variants', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'size', size, 'colour', colour, 'max_per_member', max_per_member) order by position) from public.club_variants where product_id = p.id and active), '[]'::jsonb),
    'claim', case when v_super then (select to_jsonb(c) - 'set_by' from public.club_price_claims c where c.product_id = p.id) end);
end;
$$;
revoke all on function public.admin_club_editor(uuid) from public, anon;
grant execute on function public.admin_club_editor(uuid) to authenticated;

create or replace function public.admin_list_club_batches()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_money boolean; v_finance boolean;
begin
  perform public.club_staff();
  v_money := public.has_admin_role(array['admin_super', 'admin_finance']);
  v_finance := not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  return jsonb_build_object('money', v_money,
    'suppliers', case when v_money and not v_finance then coalesce((select jsonb_agg(to_jsonb(s) order by s.name) from public.club_suppliers s), '[]'::jsonb) else '[]'::jsonb end,
    -- Finance sees the money of a shipment, not the shop pages.
    'products', case when v_finance then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'side', p.side, 'category', p.category, 'published', p.published, 'demo', p.demo,
        'cover', public.club_images_json('product', p.id) -> 0, 'images', (select count(*) from public.club_images i where i.owner_kind = 'product' and i.owner_id = p.id and i.removed_at is null and i.status = 'clean')) order by p.name)
      from public.club_products p), '[]'::jsonb) end,
    'batches', coalesce((select jsonb_agg(
        case when v_money then to_jsonb(b) else to_jsonb(b) - array['cost', 'price', 'rate_kobo_per_usd', 'rate_source', 'fx_buffer_pct'] end
        || jsonb_build_object('product_name', p.name, 'stage', public.club_stage(b.state), 'unit_total_minor', (b.price ->> 'unit_total_minor')::integer, 'paid_units', public.club_units(b.id, null, false),
             'window_ended', b.state = 'PAYMENT_OPEN' and b.window_ends_at <= timezone('utc', now()),
             'next_step', (array['ordered', 'warehouse', 'consolidated', 'shipped', 'customs', 'arrived_hub', 'ready_for_pickup'])[coalesce((select max(public.club_milestone_rank(m.milestone)) from public.club_milestones m where m.batch_id = b.id), 0) + 1])
        order by b.state = 'PAYMENT_OPEN' and b.window_ends_at <= timezone('utc', now()) desc, b.created_at desc)
      from public.club_batches b join public.club_products p on p.id = b.product_id), '[]'::jsonb));
end;
$$;

-- Orders or members, filtered, a page at a time. An export is the same rows, more of them, and is recorded. No name, phone number,
-- email, address or price ceiling is in either.
create function public.admin_club_list(p_kind text, p_filter jsonb default '{}'::jsonb, p_page integer default 1, p_export boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb; v_total integer; v_size integer := case when p_export then public.usage_setting('club_export_rows', 2000) else 25 end; v_skip integer; v_money boolean;
  f jsonb := coalesce(p_filter, '{}'::jsonb);
begin
  if p_kind = 'orders' then perform public.club_staff();
  elsif p_kind = 'members' then perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  else raise exception 'list_invalid' using errcode = '22023'; end if;
  v_money := public.has_admin_role(array['admin_super', 'admin_finance']);
  v_skip := case when p_export then 0 else (greatest(coalesce(p_page, 1), 1) - 1) * v_size end;
  perform public.staff_read_record('club_' || p_kind, null);
  if p_kind = 'orders' then
    select count(*), jsonb_agg(row order by at desc) filter (where n > v_skip and n <= v_skip + v_size) into v_total, v_rows from (
      select row_number() over (order by o.created_at desc) as n, o.created_at as at, jsonb_strip_nulls(jsonb_build_object('id', o.id, 'batch_id', o.batch_id, 'product', p.name, 'option', nullif(concat_ws(', ', nullif(v.size, ''), nullif(v.colour, '')), ''),
          'units', o.units, 'status', o.status, 'ordered_at', o.created_at, 'paid_at', o.paid_at, 'collected_at', k.collected_at,
          'total_minor', case when v_money then o.total_minor end, 'payment_id', case when v_money then o.payment_id end)) as row
        from public.club_orders o join public.club_batches b on b.id = o.batch_id join public.club_products p on p.id = b.product_id
        left join public.club_variants v on v.id = o.variant_id left join public.club_pickups k on k.order_id = o.id
       where (f ->> 'batch' is null or o.batch_id = (f ->> 'batch')::uuid) and (f ->> 'status' is null or o.status = f ->> 'status')
         and (f ->> 'from' is null or o.created_at >= (f ->> 'from')::date) and (f ->> 'to' is null or o.created_at < (f ->> 'to')::date + 1)) x;
  else
    select count(*), jsonb_agg(row order by at desc) filter (where n > v_skip and n <= v_skip + v_size) into v_total, v_rows from (
      select row_number() over (order by m.joined_at desc) as n, m.joined_at as at, jsonb_build_object('user_id', m.user_id, 'side', m.side, 'level', m.level, 'joined_at', m.joined_at,
          'orders', (select count(*) from public.club_orders o where o.user_id = m.user_id and o.paid_at is not null and m.side = 'import')) as row
        from public.club_members m where (f ->> 'side' is null or m.side = f ->> 'side') and (f ->> 'level' is null or m.level = f ->> 'level')) x;
  end if;
  if p_export then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'club_exported', 'club_' || p_kind, null, jsonb_build_object('rows', least(v_total, v_size)));
  end if;
  return jsonb_build_object('total', v_total, 'page_size', v_size, 'rows', coalesce(v_rows, '[]'::jsonb));
end;
$$;
revoke all on function public.admin_club_list(text, jsonb, integer, boolean) from public, anon;
grant execute on function public.admin_club_list(text, jsonb, integer, boolean) to authenticated;

notify pgrst, 'reload schema';
