-- Rollback for 20261211000437_club_uncollected_goods.sql
-- The orders are untouched: they were always stored as paid. Staff notes on uncollected orders are deleted (the audit log keeps them).
-- A pickup date that staff moved stays moved.

do $do$ begin
  perform cron.unschedule(jobname) from cron.job where jobname = 'askalert-club-uncollected';
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end $do$;
drop function if exists public.admin_club_uncollected_act(uuid, text, text, integer);
drop function if exists public.club_run_uncollected(timestamptz, integer);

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
    select id, public.club_pickup_code(), timezone('utc', now()) + interval '14 days'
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

CREATE OR REPLACE FUNCTION public.admin_club_list(p_kind text, p_filter jsonb DEFAULT '{}'::jsonb, p_page integer DEFAULT 1, p_export boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

drop function if exists public.club_order_shown(uuid, text);
drop table if exists public.club_uncollected;
alter table public.club_pickups drop column if exists reminded;
delete from public.price_settings where key in ('club_collect_days', 'club_collect_reminder_1_days', 'club_collect_reminder_2_days', 'club_storage_fee_day');
delete from public.feature_switches where key = 'club_uncollected_policy';
