-- Rolls back 548. The saved hub name stays in app_settings until this removes it; texts say "Lagos" again.
CREATE OR REPLACE FUNCTION public.admin_add_club_milestone(p_batch uuid, p_milestone text, p_note text DEFAULT ''::text, p_delivery_from date DEFAULT NULL::date, p_delivery_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.club_batches; v_last integer; v_to text; v_label text; r record;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  select * into b from public.club_batches where id = p_batch for update;
  if b.id is null or b.state not in ('LOCKED', 'ORDERED', 'IN_TRANSIT', 'ARRIVED_HUB', 'READY') then
    raise exception 'batch_not_locked' using errcode = '22023';
  end if;
  select coalesce(max(public.club_milestone_rank(milestone)), 0) into v_last from public.club_milestones where batch_id = p_batch;
  -- One step at a time, in order.
  if public.club_milestone_rank(p_milestone) is distinct from v_last + 1 then
    raise exception 'milestone_order' using errcode = '22023';
  end if;
  insert into public.club_milestones (batch_id, milestone, note) values (p_batch, p_milestone, left(coalesce(p_note, ''), 500));
  if p_delivery_from is not null or p_delivery_to is not null then
    update public.club_batches set delivery_from = p_delivery_from, delivery_to = p_delivery_to where id = p_batch;
  end if;
  v_to := case p_milestone when 'ordered' then 'ORDERED' when 'shipped' then 'IN_TRANSIT' when 'arrived_hub' then 'ARRIVED_HUB' when 'ready_for_pickup' then 'READY' end;
  if v_to is not null then
    perform public.club_set_state(p_batch, v_to, p_milestone);
  end if;
  if p_milestone = 'ready_for_pickup' then
    insert into public.club_pickups (order_id, code, deadline)
    select id, public.club_pickup_code(), timezone('utc', now()) + make_interval(days => case when public.feature_on('club_uncollected_policy') then public.usage_setting('club_collect_days', 14) else 14 end)
      from public.club_orders where batch_id = p_batch and status = 'paid'
    on conflict (order_id) do nothing;
  end if;
  v_label := case p_milestone when 'ordered' then 'Ordered from the supplier' when 'warehouse' then 'At the supplier warehouse'
    when 'consolidated' then 'Packed with the shipment' when 'shipped' then 'Shipped' when 'customs' then 'In customs'
    when 'arrived_hub' then 'Arrived at the Lagos hub' else 'Ready for pickup' end;
  for r in select distinct user_id from public.club_orders where batch_id = p_batch and status = 'paid' and v_to is null loop
    perform public.club_tell(r.user_id, 'import', 'Shipment update', v_label || '.', 'club.ms:' || p_batch::text || ':' || p_milestone || ':' || r.user_id::text);
  end loop;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_milestone_added', 'club_batches', p_batch, jsonb_build_object('milestone', p_milestone));
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_club_overview(p_side text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.club_settings;
begin
  perform public.club_staff();
  select * into s from public.club_settings where side = p_side;
  if s.side is null then
    raise exception 'side_invalid' using errcode = '22023';
  end if;
  return jsonb_build_object('headline', s.headline, 'intro', s.intro, 'join_fee_minor', s.join_fee_minor, 'pickup_info', s.pickup_info, 'refund_reserve_pct', s.refund_reserve_pct,
    'members', (select count(*) from public.club_members where side = p_side),
    'waiting_for_link', public.club_waiting_for_link(p_side), 'testers', (select count(*) from public.club_testers),
    'export_interest', case when p_side = 'export' then coalesce((
       select jsonb_agg(to_jsonb(x)) from (select role, category, state, count(*) as people
         from public.club_export_interest i, unnest(i.categories) category group by 1, 2, 3 order by 4 desc, 1, 2, 3) x), '[]'::jsonb)
     else '[]'::jsonb end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_item_json(p club_products, b club_batches, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return jsonb_build_object('product_id', p.id, 'batch_id', b.id, 'side', p.side, 'name', p.name, 'description', p.description, 'category', p.category, 'demo', p.demo,
    'unit_label', p.unit_label, 'units_per_carton', p.units_per_carton, 'min_units', p.min_units, 'max_units', public.club_unit_limit(p_user, p.id),
    'details', (p.details || coalesce(b.details, '{}'::jsonb)) - 'expected', 'images', public.club_pictures(p.id, b.id),
    'variants', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'size', v.size, 'colour', v.colour, 'max_per_member', v.max_per_member) order by v.position, v.size, v.colour)
                            from public.club_variants v where v.product_id = p.id and v.active), '[]'::jsonb),
    'wished', exists (select 1 from public.club_wishes where user_id = p_user and product_id = p.id),
    'fee_back', public.fee_back_now('club_order'), 'pickup_info', (select pickup_info from public.club_settings where side = p.side))
    || case when b.id is null then '{}'::jsonb else jsonb_build_object('state', b.state, 'stage', public.club_stage(b.state), 'price', public.club_price_lines(b), 'saving', public.club_saving(b),
      'progress', public.club_progress(b), 'deadline', public.club_deadline(b), 'timeline', public.club_timeline(b), 'delivery_from', b.delivery_from, 'delivery_to', b.delivery_to,
      'mine', (select jsonb_build_object('units', i.units, 'ceiling_minor', i.ceiling_minor) from public.club_interest i where i.batch_id = b.id and i.user_id = p_user and i.status = 'active')) end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_status_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    when 'CANCELLED' then v_name || ' was cancelled. If you paid, we tell you in another message how much we are returning.' end;
  if v_body is null then return new; end if;
  for r in select user_id from public.club_orders where batch_id = new.id and status in ('paid', 'collected', 'refund_due', 'refunded')
           union select user_id from public.club_interest where batch_id = new.id and status = 'active' and new.state = 'CANCELLED' loop
    perform public.club_tell_batch(r.user_id, new.id, case new.state when 'CANCELLED' then 'Shipment cancelled' when 'COMPLETED' then 'Shipment closed' when 'READY' then 'Ready for pickup' else 'Shipment update' end,
      v_body, 'club.state:' || new.id::text || ':' || new.state || ':' || r.user_id::text);
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.my_club(p_side text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := public.club_caller(p_side); s public.club_settings; m public.club_members;
begin
  select * into s from public.club_settings where side = p_side;
  select * into m from public.club_members where user_id = v_uid and side = p_side;
  return jsonb_build_object('side', p_side, 'headline', s.headline, 'intro', s.intro, 'join_fee_minor', s.join_fee_minor,
    'joined', m.user_id is not null, 'by_code', public.feature_on('club_whatsapp_join'), 'code_minutes', public.usage_setting('club_code_minutes', 15), 'level', m.level,
    'interest', case when p_side = 'export' then coalesce((
      select jsonb_agg(jsonb_build_object('role', role, 'categories', categories, 'volume_band', volume_band, 'state', state, 'business_name', business_name))
        from public.club_export_interest where user_id = v_uid), '[]'::jsonb) else '[]'::jsonb end);
end;
$function$;

drop function public.admin_save_club_hub(text,text);
drop function public.club_hub_name();
delete from public.app_settings where key = 'club_hub_name';
