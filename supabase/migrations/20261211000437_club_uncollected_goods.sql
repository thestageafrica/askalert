-- Ivy Club: goods a member paid for and did not collect. Off until a super admin turns on club_uncollected_policy.
--   * On: a reminder on two days of the collection window. After the last day the order shows as "Not collected" to staff, who decide.
--   * The order itself stays paid. The pickup code and refunds keep working. Nothing is thrown away, resold or charged by the system.
--   * Off: nothing here runs, and orders, lists and the 14 days stay as they were.
-- Down: supabase/rollbacks/20261211000437_club_uncollected_goods.down.sql

insert into public.feature_switches (key, enabled, reason) values ('club_uncollected_policy', false, 'Needs approved wording')
on conflict (key) do nothing;

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('club_collect_days', 14, 1, 180, 'club', 'days', 'Days to collect an order once it is ready (for shipments made ready after a change)'),
  ('club_collect_reminder_1_days', 7, 1, 180, 'club', 'days', 'First reminder to collect: days after the order is ready'),
  ('club_collect_reminder_2_days', 12, 1, 180, 'club', 'days', 'Second reminder to collect: days after the order is ready'),
  ('club_storage_fee_day', 0, 0, 1000000, 'club', 'naira', 'Storage fee a day after the last day: shown to staff only, never charged by the system')
on conflict (key) do nothing;

alter table public.club_pickups add column if not exists reminded integer not null default 0;

create table public.club_uncollected (
  order_id uuid primary key references public.club_orders(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'extended', 'closed')),
  since timestamptz not null,
  contacted_at timestamptz,
  contacts integer not null default 0,
  note text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index club_uncollected_open on public.club_uncollected (since) where status = 'open';
alter table public.club_uncollected enable row level security;
create policy club_uncollected_staff on public.club_uncollected for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations']));
create policy club_uncollected_service on public.club_uncollected for all to service_role using (true) with check (true);
revoke all on public.club_uncollected from anon, authenticated;

create function public.club_run_uncollected(p_now timestamptz default now(), p_limit integer default 500)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_one integer; v_two integer; v_stage integer; v_reminders integer := 0; v_cases integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not public.feature_on('club_enabled') or not public.feature_on('club_uncollected_policy') then
    return jsonb_build_object('reminders', 0, 'cases', 0);
  end if;
  insert into public.club_uncollected (order_id, since)
    select k.order_id, k.deadline from public.club_pickups k join public.club_orders o on o.id = k.order_id
     where o.status = 'paid' and k.collected_at is null and k.deadline <= p_now
       and not exists (select 1 from public.club_uncollected u where u.order_id = k.order_id and u.status in ('open', 'closed'))
     order by k.deadline limit greatest(p_limit, 1)
  on conflict (order_id) do update set status = 'open', since = excluded.since;
  get diagnostics v_cases = row_count;
  if public.plan_is_night(p_now) then return jsonb_build_object('reminders', 0, 'cases', v_cases); end if;

  v_one := least(public.usage_setting('club_collect_reminder_1_days', 7), public.usage_setting('club_collect_reminder_2_days', 12));
  v_two := greatest(public.usage_setting('club_collect_reminder_1_days', 7), public.usage_setting('club_collect_reminder_2_days', 12));
  for r in
    select k.order_id, k.deadline, k.reminded, o.user_id, o.batch_id, p.name, m.created_at as ready_at
      from public.club_pickups k join public.club_orders o on o.id = k.order_id join public.club_batches b on b.id = o.batch_id join public.club_products p on p.id = b.product_id
      join public.club_milestones m on m.batch_id = o.batch_id and m.milestone = 'ready_for_pickup'
     where o.status = 'paid' and k.collected_at is null and k.deadline > p_now and k.reminded < 2 and m.created_at <= p_now - make_interval(days => v_one)
     order by k.deadline limit greatest(p_limit, 1) for update of k skip locked
  loop
    -- A late run sends the nearest one only.
    v_stage := case when r.ready_at <= p_now - make_interval(days => v_two) then 2 else 1 end;
    continue when v_stage <= r.reminded;
    update public.club_pickups set reminded = v_stage where order_id = r.order_id;
    perform public.club_tell_batch(r.user_id, r.batch_id, 'Please collect your order',
      r.name || ' is ready. Collect it by ' || to_char(r.deadline at time zone 'Africa/Lagos', 'FMDD Mon YYYY') || '. Your code is on your order.',
      'club.collect:' || r.order_id::text || ':' || v_stage);
    v_reminders := v_reminders + 1;
  end loop;
  return jsonb_build_object('reminders', v_reminders, 'cases', v_cases);
end;
$$;
revoke all on function public.club_run_uncollected(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.club_run_uncollected(timestamptz, integer) to service_role;

-- The status staff see. The stored status does not change.
create function public.club_order_shown(p_order uuid, p_status text)
returns text language sql stable security definer set search_path = public as $$
  select case when p_status = 'paid' and public.feature_on('club_uncollected_policy')
              then coalesce((select case status when 'open' then 'uncollected' when 'closed' then 'uncollected_closed' end from public.club_uncollected where order_id = p_order), p_status)
              else p_status end;
$$;
revoke all on function public.club_order_shown(uuid, text) from public, anon, authenticated;

create function public.admin_club_uncollected_act(p_order uuid, p_action text, p_note text, p_days integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u public.club_uncollected; o public.club_orders; v_note text := left(btrim(coalesce(p_note, '')), 300); v_name text; v_by timestamptz;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  if not public.feature_on('club_uncollected_policy') then
    raise exception 'policy_off' using errcode = '22023';
  end if;
  if coalesce(p_action, '') not in ('extend', 'contact', 'close') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  if length(v_note) < 5 then
    raise exception 'note_required' using errcode = '22023';
  end if;
  if p_action = 'extend' and (p_days is null or p_days not between 1 and 90) then
    raise exception 'days_invalid' using errcode = '22023';
  end if;
  -- The order first, as pickup and refunds do.
  select * into o from public.club_orders where id = p_order for update;
  select * into u from public.club_uncollected where order_id = p_order for update;
  if u.order_id is null or u.status <> 'open' or o.status <> 'paid' then
    raise exception 'case_not_open' using errcode = '22023';
  end if;
  select p.name into v_name from public.club_batches b join public.club_products p on p.id = b.product_id where b.id = o.batch_id;
  if p_action = 'extend' then
    update public.club_pickups set deadline = greatest(deadline, now()) + make_interval(days => p_days) where order_id = p_order returning deadline into v_by;
    update public.club_uncollected set status = 'extended', note = v_note, decided_by = auth.uid(), decided_at = now() where order_id = p_order;
    perform public.club_tell_batch(o.user_id, o.batch_id, 'You have more time to collect',
      'Collect ' || v_name || ' by ' || to_char(v_by at time zone 'Africa/Lagos', 'FMDD Mon YYYY') || '. Your code is on your order.', 'club.extend:' || p_order::text || ':' || v_by::text);
  elsif p_action = 'contact' then
    if u.contacted_at > now() - interval '1 day' then
      raise exception 'contacted_today' using errcode = '22023';
    end if;
    update public.club_uncollected set contacted_at = now(), contacts = contacts + 1, note = v_note, decided_by = auth.uid(), decided_at = now() where order_id = p_order;
    perform public.club_tell_batch(o.user_id, o.batch_id, 'Your order is still waiting for you',
      v_name || ' has not been collected. Please collect it with the code on your order, or contact us from Help.', 'club.contact:' || p_order::text || ':' || (u.contacts + 1));
  else
    update public.club_uncollected set status = 'closed', note = v_note, decided_by = auth.uid(), decided_at = now() where order_id = p_order;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_uncollected_' || p_action, 'club_orders', p_order, jsonb_strip_nulls(jsonb_build_object('reason', v_note, 'days', case when p_action = 'extend' then p_days end)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_club_uncollected_act(uuid, text, text, integer) from public, anon;
grant execute on function public.admin_club_uncollected_act(uuid, text, text, integer) to authenticated;

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_sig::regprocedure), chr(13), ''); i int := 1;
begin
  while i < array_length(p_pairs, 1) loop
    if position(p_pairs[i] in d) = 0 then raise exception 'patch_target_missing: % %', p_sig, i; end if;
    d := replace(d, p_pairs[i], p_pairs[i + 1]);
    i := i + 2;
  end loop;
  execute d;
end;
$$;

select pg_temp.patch('public.admin_add_club_milestone(uuid,text,text,date,date)', array[
  $a$timezone('utc', now()) + interval '14 days'$a$,
  $a$timezone('utc', now()) + make_interval(days => case when public.feature_on('club_uncollected_policy') then public.usage_setting('club_collect_days', 14) else 14 end)$a$]);

select pg_temp.patch('public.admin_club_list(text,jsonb,integer,boolean)', array[
  $a$'status', o.status, 'ordered_at'$a$, $a$'status', public.club_order_shown(o.id, o.status), 'ordered_at'$a$,
  $a$'collected_at', k.collected_at,$a$, $a$'collected_at', k.collected_at,
          'uncollected', case when public.club_order_shown(o.id, o.status) like 'uncollected%' then (
            select jsonb_strip_nulls(jsonb_build_object('since', u.since, 'days', greatest(0, floor(extract(epoch from now() - u.since) / 86400))::integer, 'contacts', u.contacts, 'contacted_at', u.contacted_at, 'note', u.note,
                     'fee_minor', nullif(greatest(0, floor(extract(epoch from now() - u.since) / 86400))::bigint * public.usage_setting('club_storage_fee_day', 0), 0)))
              from public.club_uncollected u where u.order_id = o.id) end,$a$,
  $a$o.status = f ->> 'status'$a$, $a$public.club_order_shown(o.id, o.status) = f ->> 'status'$a$]);

do $do$ begin
  perform cron.schedule('askalert-club-uncollected', '25 * * * *', $job$select public.club_run_uncollected();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $do$;
