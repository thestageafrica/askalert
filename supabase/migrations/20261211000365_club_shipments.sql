-- Phase 15, prompt 156: milestones, pickup codes, claims and the member level.
-- Down: supabase/rollbacks/20261211000365_club_shipments.down.sql

create table if not exists public.club_milestones (
  batch_id   uuid not null references public.club_batches (id) on delete cascade,
  milestone  text not null check (milestone in ('ordered', 'warehouse', 'consolidated', 'shipped', 'customs', 'arrived_hub', 'ready_for_pickup')),
  note       text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default timezone('utc', now()),
  primary key (batch_id, milestone)
);
create table if not exists public.club_pickups (
  order_id     uuid primary key references public.club_orders (id) on delete cascade,
  code         text not null,
  attempts     integer not null default 0,
  deadline     timestamptz not null,
  collected_at timestamptz,
  collected_by uuid,
  confirmed_at timestamptz
);
create table if not exists public.club_claims (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null unique references public.club_orders (id),
  kind         text not null check (kind in ('damaged', 'missing', 'wrong')),
  details      text not null check (length(details) between 10 and 1000),
  status       text not null default 'open' check (status in ('open', 'refunded', 'replaced', 'rejected')),
  refund_minor integer,
  decided_by   uuid,
  decided_at   timestamptz,
  created_at   timestamptz not null default timezone('utc', now())
);
alter table public.club_settings add column if not exists pickup_info text not null default '' check (length(pickup_info) <= 500);
do $$
declare t text;
begin
  foreach t in array array['club_milestones', 'club_pickups', 'club_claims'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

create or replace function public.club_milestone_rank(p text)
returns integer language sql immutable set search_path = public as $$
  select array_position(array['ordered', 'warehouse', 'consolidated', 'shipped', 'customs', 'arrived_hub', 'ready_for_pickup'], p);
$$;
revoke all on function public.club_milestone_rank(text) from public, anon, authenticated;

create or replace function public.admin_add_club_milestone(p_batch uuid, p_milestone text, p_note text default '',
                                                           p_delivery_from date default null, p_delivery_to date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
    select id, lpad((floor(random() * 1000000))::integer::text, 6, '0'), timezone('utc', now()) + interval '14 days'
      from public.club_orders where batch_id = p_batch and status = 'paid'
    on conflict (order_id) do nothing;
  end if;
  v_label := case p_milestone when 'ordered' then 'Ordered from the supplier' when 'warehouse' then 'At the supplier warehouse'
    when 'consolidated' then 'Packed with the shipment' when 'shipped' then 'Shipped' when 'customs' then 'In customs'
    when 'arrived_hub' then 'Arrived at the Lagos hub' else 'Ready for pickup' end;
  for r in select distinct user_id from public.club_orders where batch_id = p_batch and status = 'paid' loop
    perform public.club_tell(r.user_id, 'import', 'Shipment update', v_label || '.', 'club.ms:' || p_batch::text || ':' || p_milestone || ':' || r.user_id::text);
  end loop;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_milestone_added', 'club_batches', p_batch, jsonb_build_object('milestone', p_milestone));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_add_club_milestone(uuid, text, text, date, date) from public, anon;
grant execute on function public.admin_add_club_milestone(uuid, text, text, date, date) to authenticated, service_role;

create or replace function public.club_tracking(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import'); o public.club_orders; b public.club_batches;
begin
  select * into o from public.club_orders where id = p_order and user_id = v_uid;
  if o.id is null then
    raise exception 'order_not_found' using errcode = '22023';
  end if;
  select * into b from public.club_batches where id = o.batch_id;
  return jsonb_build_object('delivery_from', b.delivery_from, 'delivery_to', b.delivery_to,
    'milestones', coalesce((select jsonb_agg(jsonb_build_object('milestone', milestone, 'note', note, 'at', created_at) order by public.club_milestone_rank(milestone))
                              from public.club_milestones where batch_id = b.id), '[]'::jsonb),
    'pickup', (select jsonb_build_object('code', case when collected_at is null then code end, 'deadline', deadline, 'collected_at', collected_at,
                  'confirmed_at', confirmed_at, 'info', (select pickup_info from public.club_settings where side = 'import'))
                 from public.club_pickups where order_id = o.id),
    'claim', (select jsonb_build_object('kind', kind, 'status', status) from public.club_claims where order_id = o.id));
end;
$$;
revoke all on function public.club_tracking(uuid) from public, anon;
grant execute on function public.club_tracking(uuid) to authenticated, service_role;

create or replace function public.admin_club_collect(p_order uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.club_pickups; o public.club_orders;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  select * into o from public.club_orders where id = p_order for update;
  select * into k from public.club_pickups where order_id = p_order for update;
  if k.order_id is null or k.collected_at is not null or o.status <> 'paid' then
    return jsonb_build_object('ok', false, 'code', 'not_collectable');
  end if;
  if k.attempts >= 5 then
    return jsonb_build_object('ok', false, 'code', 'too_many_attempts');
  end if;
  if k.code is distinct from btrim(coalesce(p_code, '')) then
    update public.club_pickups set attempts = attempts + 1 where order_id = p_order;
    return jsonb_build_object('ok', false, 'code', 'wrong_code');
  end if;
  update public.club_pickups set collected_at = timezone('utc', now()), collected_by = auth.uid() where order_id = p_order;
  update public.club_orders set status = 'collected' where id = p_order;
  update public.club_members set level = 'ivy' where user_id = o.user_id and side = 'import';
  if not found then
    insert into public.club_members (user_id, side, level) values (o.user_id, 'import', 'ivy');
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_order_collected', 'club_orders', p_order, '{}'::jsonb);
  perform public.club_tell(o.user_id, 'import', 'Delivered', 'You collected your order. You are now an Ivy Club Member.', 'club.collected:' || p_order::text);
  if not exists (select 1 from public.club_orders where batch_id = o.batch_id and status = 'paid') then
    perform public.club_set_state(o.batch_id, 'COMPLETED', 'all collected');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_club_collect(uuid, text) from public, anon;
grant execute on function public.admin_club_collect(uuid, text) to authenticated, service_role;

create or replace function public.club_confirm_received(p_order uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  update public.club_pickups k set confirmed_at = coalesce(confirmed_at, timezone('utc', now()))
    from public.club_orders o where o.id = k.order_id and o.id = p_order and o.user_id = v_uid and k.collected_at is not null;
  if not found then
    raise exception 'order_not_found' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_confirm_received(uuid) from public, anon;
grant execute on function public.club_confirm_received(uuid) to authenticated, service_role;

create or replace function public.club_open_claim(p_order uuid, p_kind text, p_details text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  if not exists (select 1 from public.club_orders o join public.club_pickups k on k.order_id = o.id
                  where o.id = p_order and o.user_id = v_uid and o.status = 'collected' and k.collected_at > timezone('utc', now()) - interval '48 hours') then
    raise exception 'claim_closed' using errcode = '22023';
  end if;
  insert into public.club_claims (order_id, kind, details) values (p_order, p_kind, btrim(p_details)) on conflict (order_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_open_claim(uuid, text, text) from public, anon;
grant execute on function public.club_open_claim(uuid, text, text) to authenticated, service_role;

create or replace function public.admin_club_claims(p_id uuid default null, p_outcome text default null, p_refund_minor integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.club_claims; o public.club_orders;
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  if p_id is not null then
    perform public.club_staff(array['admin_super', 'admin_operations']);
    select * into c from public.club_claims where id = p_id and status = 'open' for update;
    if c.id is null or p_outcome not in ('refunded', 'replaced', 'rejected') then
      raise exception 'claim_invalid' using errcode = '22023';
    end if;
    select * into o from public.club_orders where id = c.order_id;
    if p_outcome = 'refunded' then
      -- Money back is a super admin's decision.
      perform public.club_staff(array['admin_super']);
      if p_refund_minor is null or p_refund_minor not between 1 and o.total_minor then
        raise exception 'invalid_amount' using errcode = '22023';
      end if;
      perform public.club_queue_refund(o.id, 'Ivy Club: claim at pickup', p_refund_minor);
    end if;
    update public.club_claims set status = p_outcome, refund_minor = case when p_outcome = 'refunded' then p_refund_minor end,
           decided_by = auth.uid(), decided_at = timezone('utc', now()) where id = c.id;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'club_claim_decided', 'club_claims', c.id, jsonb_build_object('outcome', p_outcome, 'refund_minor', p_refund_minor));
    perform public.club_tell(o.user_id, 'import', 'Your claim was answered', 'Open your Ivy Club page to see the outcome.', 'club.claim:' || c.id::text);
  end if;
  perform public.staff_read_record('club_claims', null);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'order_id', order_id, 'kind', kind, 'details', details, 'status', status) order by created_at desc)
                     from public.club_claims), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_club_claims(uuid, text, integer) from public, anon;
grant execute on function public.admin_club_claims(uuid, text, integer) to authenticated, service_role;

create or replace function public.admin_save_club_pickup(p_info text, p_reserve_pct integer)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super']);
  update public.club_settings set pickup_info = btrim(coalesce(p_info, '')), refund_reserve_pct = coalesce(p_reserve_pct, refund_reserve_pct),
         updated_by = auth.uid(), updated_at = timezone('utc', now()) where side = 'import';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_settings_changed', 'club_settings', null, jsonb_build_object('reserve_pct', p_reserve_pct));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_save_club_pickup(text, integer) from public, anon;
grant execute on function public.admin_save_club_pickup(text, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
