-- =============================================================================
-- Migration 280: the vendor pays the payout fee.
--
-- payouts.amount_minor stays what the vendor earned on that row. The fee table is snapshotted on each new transfer
-- payout; at release the fee comes off what is sent:
--   sent = amount_minor + carried_in_minor - payout_fee_minor - stamp_duty_minor
-- A payout whose fee is too large a share (or below the minimum) stays pending and goes with a later one.
-- Only the transfer path has a transfer fee, so direct_split payouts are unchanged.
-- Down: supabase/rollbacks/20261211000280_payout_fee_vendor.down.sql
-- =============================================================================

create table if not exists public.payout_fee_settings (
  id bigint generated always as identity primary key,
  -- Ascending; the last has up_to_minor null. Flutterwave's figures: owner to confirm.
  ranges jsonb not null,
  min_payout_minor integer not null default 0 check (min_payout_minor between 0 and 10000000),
  fee_share_limit_pct integer not null default 50 check (fee_share_limit_pct between 1 and 100),
  reason text not null,
  created_by uuid,
  created_at timestamptz not null default timezone('utc', now())
);
alter table public.payout_fee_settings enable row level security;
revoke all on table public.payout_fee_settings from public, anon, authenticated;
grant select on public.payout_fee_settings to authenticated;
grant select, insert on public.payout_fee_settings to service_role;
drop policy if exists payout_fee_settings_admin_read on public.payout_fee_settings;
create policy payout_fee_settings_admin_read on public.payout_fee_settings for select to authenticated using (public.is_admin());

insert into public.payout_fee_settings (ranges, reason)
select '[{"up_to_minor":500000,"fee_minor":1075,"stamp_duty_minor":0,"confirmed":false},
         {"up_to_minor":5000000,"fee_minor":2688,"stamp_duty_minor":0,"confirmed":false},
         {"up_to_minor":null,"fee_minor":5375,"stamp_duty_minor":0,"confirmed":false}]'::jsonb,
       'starting figures, owner to confirm'
 where not exists (select 1 from public.payout_fee_settings);

alter table public.payouts
  add column if not exists fee_snapshot jsonb,
  add column if not exists payout_fee_minor integer not null default 0 check (payout_fee_minor >= 0),
  add column if not exists stamp_duty_minor integer not null default 0 check (stamp_duty_minor >= 0),
  -- What the transfer costs AskAlert by the table, whoever bears it.
  add column if not exists payout_fee_cost_minor integer not null default 0 check (payout_fee_cost_minor >= 0),
  add column if not exists stamp_duty_cost_minor integer not null default 0 check (stamp_duty_cost_minor >= 0),
  add column if not exists provider_fee_minor integer check (provider_fee_minor >= 0),
  add column if not exists carried_in_minor integer not null default 0 check (carried_in_minor >= 0),
  add column if not exists carried_by uuid references public.payouts (id) on delete set null,
  add column if not exists below_minimum_at timestamptz;

create or replace function public.payout_fee_current_snapshot()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'ranges', f.ranges, 'min_payout_minor', f.min_payout_minor, 'fee_share_limit_pct', f.fee_share_limit_pct,
    'bearer', coalesce((select r.payout_fee_bearer from public.get_active_rate_settings() r), 'vendor'))
  from public.payout_fee_settings f order by f.id desc limit 1;
$$;

-- fee and stamp: the table's figures. deducted_*: what the vendor pays. held: do not send this amount yet.
create or replace function public.payout_fee_for(p_snapshot jsonb, p_total_minor bigint)
returns jsonb
language sql immutable set search_path = public
as $$
  with r as (
    select coalesce((x.v->>'fee_minor')::integer, 0) as fee, coalesce((x.v->>'stamp_duty_minor')::integer, 0) as stamp
      from jsonb_array_elements(p_snapshot->'ranges') with ordinality as x(v, n)
     where x.v->>'up_to_minor' is null or p_total_minor <= (x.v->>'up_to_minor')::bigint
     order by x.n limit 1
  ), d as (
    select r.fee, r.stamp,
           case when p_snapshot->>'bearer' = 'platform' then 0 else r.fee end as dfee,
           case when p_snapshot->>'bearer' = 'platform' then 0 else r.stamp end as dstamp
      from r
  )
  select jsonb_build_object(
    'fee_minor', d.fee, 'stamp_duty_minor', d.stamp, 'deducted_fee_minor', d.dfee, 'deducted_stamp_minor', d.dstamp,
    'held', p_total_minor < coalesce((p_snapshot->>'min_payout_minor')::bigint, 0)
            or (d.dfee + d.dstamp > 0
                and (d.dfee + d.dstamp)::bigint * 100 >= coalesce((p_snapshot->>'fee_share_limit_pct')::integer, 50) * p_total_minor))
  from d;
$$;

create or replace function public.payout_net_minor(p_payout_id uuid)
returns integer
language sql stable security definer set search_path = public
as $$
  select amount_minor + carried_in_minor - payout_fee_minor - stamp_duty_minor from public.payouts where id = p_payout_id;
$$;

create or replace function public.payouts_snapshot_fee()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.method = 'transfer' and new.fee_snapshot is null then
    new.fee_snapshot := public.payout_fee_current_snapshot();
  end if;
  return new;
end;
$$;
-- Named to run after payouts_choose_method.
drop trigger if exists payouts_snapshot_fee on public.payouts;
create trigger payouts_snapshot_fee before insert on public.payouts
  for each row execute function public.payouts_snapshot_fee();

-- Called by the two release paths just before a payout moves to processing. False: it stays pending.
create or replace function public.payout_fee_apply(p_payout_id uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  c record;
  v_ids uuid[] := '{}';
  v_carried integer := 0;
  v jsonb;
  v_user uuid;
begin
  select * into p from public.payouts where id = p_payout_id for update;
  if p.id is null or p.status <> 'pending' then
    return false;
  end if;
  if p.method is distinct from 'transfer' or p.fee_snapshot is null then
    return true;
  end if;
  for c in
    select q.id, q.amount_minor from public.payouts q
     where q.vendor_profile_id = p.vendor_profile_id and q.id <> p.id and q.method = 'transfer'
       and q.status = 'pending' and not q.frozen and q.below_minimum_at is not null
       and q.eligible_at is not null and q.eligible_at <= timezone('utc', now())
       and not public.payout_awaits_settlement(q.payment_id)
       and not exists (select 1 from public.bookings b where b.id = q.booking_id and b.current_stage = 'disputed')
     for update of q
  loop
    v_ids := v_ids || c.id;
    v_carried := v_carried + c.amount_minor;
  end loop;
  v := public.payout_fee_for(p.fee_snapshot, (p.amount_minor + v_carried)::bigint);
  if (v->>'held')::boolean then
    if p.below_minimum_at is null then
      update public.payouts set below_minimum_at = timezone('utc', now()) where id = p.id;
      select vp.user_id into v_user from public.vendor_profiles vp where vp.id = p.vendor_profile_id;
      if v_user is not null then
        perform public.notify(v_user::text, 'vendor', 'payout.below_minimum',
          jsonb_build_object('amount', public.format_naira_minor(p.amount_minor), 'amount_minor', p.amount_minor),
          null, 'payout_below_min:' || p.id::text, p.id::text, null);
      end if;
    end if;
    return false;
  end if;
  update public.payouts
     set status = 'processing', carried_by = p.id, released_at = timezone('utc', now()), release_note = 'carried'
   where id = any(v_ids);
  update public.payouts
     set carried_in_minor = v_carried,
         payout_fee_minor = (v->>'deducted_fee_minor')::integer,
         stamp_duty_minor = (v->>'deducted_stamp_minor')::integer,
         payout_fee_cost_minor = (v->>'fee_minor')::integer,
         stamp_duty_cost_minor = (v->>'stamp_duty_minor')::integer,
         below_minimum_at = null
   where id = p.id;
  return true;
end;
$$;

-- Paid: close the carried payouts and book the fee kept. Failed: give the carried ones back and clear the fee.
create or replace function public.payouts_fee_status()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  c record;
  v_group uuid;
  v_fee integer := new.payout_fee_minor + new.stamp_duty_minor;
begin
  if new.status = old.status then
    return new;
  end if;
  if new.status = 'paid' then
    for c in select * from public.payouts where carried_by = new.id and status = 'processing' for update loop
      update public.payouts set status = 'paid', paid_at = timezone('utc', now()), provider_ref = new.provider_ref where id = c.id;
      v_group := gen_random_uuid();
      insert into public.ledger_entries (entry_group_id, payment_id, payout_id, booking_id, account,
        direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo) values
        (v_group, c.payment_id, c.id, c.booking_id, 'vendor_payable', 'debit', c.amount_minor, c.amount_minor, 0, 'NGN', 'payout_out', 'Vendor payout sent'),
        (v_group, c.payment_id, c.id, c.booking_id, 'vendor_paid', 'credit', c.amount_minor, 0, c.amount_minor, 'NGN', 'payout_paid', 'Vendor paid');
      perform public.assert_ledger_group_balanced(v_group);
    end loop;
    if v_fee > 0 then
      v_group := gen_random_uuid();
      insert into public.ledger_entries (entry_group_id, payment_id, payout_id, booking_id, account,
        direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo) values
        (v_group, new.payment_id, new.id, new.booking_id, 'vendor_paid', 'debit', v_fee, v_fee, 0, 'NGN', 'payout_fee_vendor', 'Payout fee kept from the payout'),
        (v_group, new.payment_id, new.id, new.booking_id, 'payout_fee_recovered', 'credit', v_fee, 0, v_fee, 'NGN', 'payout_fee_recovered', 'Payout fee recovered');
      perform public.assert_ledger_group_balanced(v_group);
    end if;
  elsif new.status = 'failed' then
    update public.payouts
       set status = 'pending', carried_by = null, released_at = null, release_note = null,
           below_minimum_at = timezone('utc', now())
     where carried_by = new.id;
    new.carried_in_minor := 0;
    new.payout_fee_minor := 0;
    new.stamp_duty_minor := 0;
    new.payout_fee_cost_minor := 0;
    new.stamp_duty_cost_minor := 0;
  end if;
  return new;
end;
$$;
drop trigger if exists payouts_fee_status on public.payouts;
create trigger payouts_fee_status before update of status on public.payouts
  for each row execute function public.payouts_fee_status();

-- The release paths and the sender. -------------------------------------------------------------
do $do$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.admin_release_payout(uuid, text)'::regprocedure);
  v_new := regexp_replace(v_def, E'(\n[ \t]*update public\\.payouts\\s+set status = ''processing'')',
    E'\n  if not public.payout_fee_apply(p_payout_id) then\n    return jsonb_build_object(''ok'', true, ''status'', ''pending'', ''reason'', ''below_minimum'');\n  end if;\\1');
  if v_new = v_def then raise exception 'admin_release_payout did not match'; end if;
  execute v_new;

  v_def := pg_get_functiondef('public.release_due_payouts()'::regprocedure);
  v_new := regexp_replace(v_def, E'(\n[ \t]*update public\\.payouts\\s+set status = ''processing'')',
    E'\n    if not public.payout_fee_apply(v_p.id) then continue; end if;\\1');
  if v_new = v_def then raise exception 'release_due_payouts did not match'; end if;
  execute v_new;

  v_def := pg_get_functiondef('public.service_payout_transfer_claim(integer, integer)'::regprocedure);
  v_new := replace(v_def, 'and p.provider_transfer_id is null',
    'and p.provider_transfer_id is null and p.carried_by is null
       and not exists (select 1 from public.payouts cp join public.bookings cb on cb.id = cp.booking_id
                        where cp.carried_by = p.id and (cp.frozen or cb.current_stage = ''disputed''))');
  v_new := replace(v_new, E'         t.amount_minor,\n', E'         public.payout_net_minor(t.id),\n');
  if position('payout_net_minor' in v_new) = 0 or position('carried_by is null' in v_new) = 0 then
    raise exception 'service_payout_transfer_claim did not match';
  end if;
  execute v_new;
end $do$;

-- What the provider says a transfer cost, for the margin figures.
create or replace function public.service_record_payout_actual_fee(p_reference text, p_fee_minor integer)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_service_role() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_fee_minor is null or p_fee_minor < 0 then
    return;
  end if;
  update public.payouts set provider_fee_minor = p_fee_minor
   where reference = regexp_replace(coalesce(p_reference, ''), '-a[0-9]+$', '');
end;
$$;

-- What the vendor and the admin see. ------------------------------------------------------------
create or replace function public.payout_figures(p_payout_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'gross_minor', p.amount_minor + p.carried_in_minor,
    'payout_fee_minor', f.fee,
    'net_minor', p.amount_minor + p.carried_in_minor - f.fee,
    'fee_estimated', f.estimated,
    'carried_in_minor', p.carried_in_minor,
    'below_minimum', p.status = 'pending' and p.below_minimum_at is not null,
    'sent_with_another', p.carried_by is not null)
  from public.payouts p
  cross join lateral (
    select case
             when p.status = 'pending' and p.method = 'transfer' and p.fee_snapshot is not null then
               (public.payout_fee_for(p.fee_snapshot, p.amount_minor)->>'deducted_fee_minor')::integer
               + (public.payout_fee_for(p.fee_snapshot, p.amount_minor)->>'deducted_stamp_minor')::integer
             else p.payout_fee_minor + p.stamp_duty_minor end as fee,
           p.status = 'pending' and p.method = 'transfer' and p.fee_snapshot is not null as estimated
  ) f
  where p.id = p_payout_id;
$$;

alter function public.vendor_list_earnings() rename to vendor_list_earnings_pre280;
revoke all on function public.vendor_list_earnings_pre280() from public, anon, authenticated;
create or replace function public.vendor_list_earnings()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  -- The older function checks who is asking and picks only their rows.
  return coalesce((
    select jsonb_agg(x.v || public.payout_figures((x.v->>'id')::uuid) order by x.n)
      from jsonb_array_elements(public.vendor_list_earnings_pre280()) with ordinality as x(v, n)), '[]'::jsonb);
end;
$$;
revoke all on function public.vendor_list_earnings() from public, anon;
grant execute on function public.vendor_list_earnings() to authenticated;

alter function public.admin_list_release_queue(text) rename to admin_list_release_queue_pre280;
revoke all on function public.admin_list_release_queue_pre280(text) from public, anon, authenticated;
create or replace function public.admin_list_release_queue(p_state text default 'all')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  -- The older function checks the caller.
  v jsonb := public.admin_list_release_queue_pre280(p_state);
begin
  return jsonb_set(v, '{rows}', coalesce((
    select jsonb_agg(x.v || public.payout_figures((x.v->>'id')::uuid) order by x.n)
      from jsonb_array_elements(v->'rows') with ordinality as x(v, n)), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_release_queue(text) from public, anon;
grant execute on function public.admin_list_release_queue(text) to authenticated;

alter function public.get_vendor_payout_detail(uuid) rename to get_vendor_payout_detail_pre280;
revoke all on function public.get_vendor_payout_detail_pre280(uuid) from public, anon, authenticated;
create or replace function public.get_vendor_payout_detail(p_payout_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function checks that the caller owns the payout or is an admin.
  v jsonb := public.get_vendor_payout_detail_pre280(p_payout_id);
  f jsonb := public.payout_figures(p_payout_id);
begin
  return v || jsonb_build_object('gross_amount_minor', f->'gross_minor', 'payout_fee_minor', f->'payout_fee_minor',
    'net_amount_minor', f->'net_minor', 'fee_estimated', f->'fee_estimated');
end;
$$;
revoke all on function public.get_vendor_payout_detail(uuid) from public, anon;
grant execute on function public.get_vendor_payout_detail(uuid) to authenticated;

-- Notices. ----------------------------------------------------------------------------------------
insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values ('payout.below_minimum', 'vendor', 'Payout carried over',
  'Your balance is below the minimum payout. {{amount}} will be sent with your next payout.',
  '/vendor/earnings/', '["in_app","push","email"]'::jsonb, null)
on conflict (event_key) do nothing;
insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes)
values ('payout.below_minimum', 'vendor', 'vendor_payout_update', 0)
on conflict (event_type, mode) do nothing;

-- "on its way" and "sent" notices give the amount, the fee and what arrives. The amount the message templates
-- carry (WhatsApp) is what arrives.
create or replace function public.payout_notice_fee_line()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v_gross integer;
  v_fee integer;
begin
  if new.dedupe_key ~ '^payout_(processing|paid):[0-9a-f-]{36}$' then
    select * into p from public.payouts where id = split_part(new.dedupe_key, ':', 2)::uuid;
    v_fee := p.payout_fee_minor + p.stamp_duty_minor;
    v_gross := p.amount_minor + p.carried_in_minor;
    if v_fee > 0 or p.carried_in_minor > 0 then
      new.body := replace(new.body, public.format_naira_minor(p.amount_minor), public.format_naira_minor(v_gross))
        || ' Payout fee: ' || public.format_naira_minor(v_fee) || ', the cost of sending money to your bank. You receive '
        || public.format_naira_minor(v_gross - v_fee) || '.';
      new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object(
        'amount', public.format_naira_minor(v_gross - v_fee), 'amount_minor', v_gross - v_fee,
        'payout_gross_minor', v_gross, 'payout_fee_minor', v_fee);
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists notifications_payout_fee_line on public.notifications;
create trigger notifications_payout_fee_line before insert on public.notifications
  for each row execute function public.payout_notice_fee_line();

do $do$
declare
  v_def text := pg_get_functiondef('public.vendor_event_email_facts(uuid)'::regprocedure);
  v_new text;
begin
  v_new := regexp_replace(v_def, E'(\n[ \t]*if nullif\\(btrim\\(coalesce\\(v_data->>''plan_name'')',
    E'\n  if coalesce(v_data->>''payout_gross_minor'', '''') ~ ''^\\\\d{1,12}$'' then\n    v_out := v_out || jsonb_build_object(''payoutGrossMinor'', (v_data->>''payout_gross_minor'')::bigint,\n      ''payoutFeeMinor'', (v_data->>''payout_fee_minor'')::bigint);\n  end if;\\1');
  if v_new = v_def then raise exception 'vendor_event_email_facts did not match'; end if;
  execute v_new;
end $do$;

-- The setting. -----------------------------------------------------------------------------------
create or replace function public.admin_get_payout_fee_settings()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (select jsonb_build_object('ranges', ranges, 'min_payout_minor', min_payout_minor,
    'fee_share_limit_pct', fee_share_limit_pct) from public.payout_fee_settings order by id desc limit 1);
end;
$$;

create or replace function public.admin_set_payout_fee_settings(
  p_ranges jsonb, p_min_payout_minor integer, p_fee_share_limit_pct integer, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old jsonb;
  v_prev bigint := 0;
  v_r record;
  v_n integer;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change the payout fee' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_min_payout_minor is null or p_min_payout_minor not between 0 and 10000000
     or p_fee_share_limit_pct is null or p_fee_share_limit_pct not between 1 and 100
     or p_ranges is null or jsonb_typeof(p_ranges) <> 'array' or jsonb_array_length(p_ranges) not between 1 and 10 then
    raise exception 'out_of_bounds: payout fee settings' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_ranges);
  for v_r in select x.v, x.n from jsonb_array_elements(p_ranges) with ordinality as x(v, n) order by x.n loop
    if coalesce((v_r.v->>'fee_minor')::numeric, -1) not between 0 and 100000
       or coalesce((v_r.v->>'stamp_duty_minor')::numeric, -1) not between 0 and 100000
       or (v_r.n = v_n) is distinct from (v_r.v->>'up_to_minor' is null)
       or (v_r.n < v_n and coalesce((v_r.v->>'up_to_minor')::numeric, 0) <= v_prev) then
      raise exception 'out_of_bounds: payout fee range %', v_r.n using errcode = '22023';
    end if;
    v_prev := coalesce((v_r.v->>'up_to_minor')::bigint, v_prev);
  end loop;
  v_old := public.admin_get_payout_fee_settings();
  insert into public.payout_fee_settings (ranges, min_payout_minor, fee_share_limit_pct, reason, created_by)
  values (p_ranges, p_min_payout_minor, p_fee_share_limit_pct, left(v_reason, 500), auth.uid());
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'admin'), 'payment_figures_changed', 'payout_fee_settings', null,
    jsonb_build_object('reason', left(v_reason, 500), 'old', v_old, 'new', public.admin_get_payout_fee_settings()));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.payout_fee_current_snapshot() from public, anon, authenticated;
revoke all on function public.payout_fee_for(jsonb, bigint) from public, anon, authenticated;
revoke all on function public.payout_net_minor(uuid) from public, anon, authenticated;
revoke all on function public.payouts_snapshot_fee() from public, anon, authenticated;
revoke all on function public.payout_fee_apply(uuid) from public, anon, authenticated;
revoke all on function public.payouts_fee_status() from public, anon, authenticated;
revoke all on function public.payout_figures(uuid) from public, anon, authenticated;
revoke all on function public.payout_notice_fee_line() from public, anon, authenticated;
revoke all on function public.service_record_payout_actual_fee(text, integer) from public, anon, authenticated;
revoke all on function public.admin_get_payout_fee_settings() from public, anon;
revoke all on function public.admin_set_payout_fee_settings(jsonb, integer, integer, text) from public, anon;
grant execute on function public.payout_fee_current_snapshot() to service_role;
grant execute on function public.payout_fee_for(jsonb, bigint) to service_role;
grant execute on function public.payout_net_minor(uuid) to service_role;
grant execute on function public.payout_fee_apply(uuid) to service_role;
grant execute on function public.payout_figures(uuid) to service_role;
grant execute on function public.service_record_payout_actual_fee(text, integer) to service_role;
grant execute on function public.admin_get_payout_fee_settings() to authenticated, service_role;
grant execute on function public.admin_set_payout_fee_settings(jsonb, integer, integer, text) to authenticated, service_role;

-- Margin: what the transfer fee and stamp duty cost, less what the vendor paid. ------------------
create or replace function public.payment_margin_rows(p_from timestamptz, p_to timestamptz)
returns table (payment_id uuid, purpose text, paid_at timestamptz, variance_minor integer, uncovered boolean, margin_minor bigint)
language sql stable security definer set search_path = public
as $$
  with base as (
    select p.* from public.payments p
     where p.purpose <> 'fee_topup'
       and ((p.paid_at >= p_from and p.paid_at < p_to)
            or exists (select 1 from public.payment_fee_events e where e.payment_id = p.id and e.created_at >= p_from and e.created_at < p_to)
            or exists (select 1 from public.payouts o where o.payment_id = p.id and o.method = 'transfer'
                        and o.paid_at >= p_from and o.paid_at < p_to))
  ), figures as (
    select b.id, b.purpose, b.paid_at, b.processing_variance_minor,
      coalesce((select sum(t.amount_minor + t.processing_fee_minor - t.processing_fee_vat_minor - coalesce(t.provider_cost_minor, 0))
                  from public.payments t where t.parent_payment_id = b.id and t.status in ('paid', 'partially_refunded')), 0) as topup,
      case when b.status in ('paid', 'partially_refunded', 'refunded') and b.paid_at is not null then
        floor(coalesce(b.commission_minor, 0)::numeric * greatest(b.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
          where r.payment_id = b.id and r.covers = 'price' and r.status <> 'failed'), 0), 0) / greatest(b.amount_minor, 1))::bigint
        + coalesce(b.staged_payment_fee_minor, 0) else 0 end as kept,
      b.processing_fee_minor - b.processing_fee_vat_minor as line,
      coalesce(b.provider_cost_minor, (select a.fee_minor from public.processor_fee_actuals a where a.payment_id = b.id), 0) as cost,
      coalesce(b.stampduty_minor, 0) as stamp,
      coalesce((select sum(r.amount_minor) from public.refunds r
                 where r.payment_id = b.id and r.covers = 'processing_fee' and r.status <> 'failed' and r.reason_code <> 'fee_shortfall_cancel'), 0) as fee_refunds,
      coalesce((select sum(e.amount_minor + e.fee_minor) from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'chargeback'), 0)
        + coalesce((select sum(e.fee_minor) from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'double_charge'), 0) as lost,
      -- A transfer payout from before the fee table had no snapshot: today's table says what it cost.
      coalesce((select sum(
          o.payout_fee_minor + o.stamp_duty_minor
          - coalesce(o.provider_fee_minor, case when o.fee_snapshot is null
              then (public.payout_fee_for(public.payout_fee_current_snapshot(), o.amount_minor)->>'fee_minor')::integer
              else o.payout_fee_cost_minor end)
          - case when o.fee_snapshot is null
              then (public.payout_fee_for(public.payout_fee_current_snapshot(), o.amount_minor)->>'stamp_duty_minor')::integer
              else o.stamp_duty_cost_minor end)
        from public.payouts o
       where o.payment_id = b.id and o.method = 'transfer' and o.status = 'paid' and o.carried_by is null), 0) as payout_adj,
      coalesce((b.processing_snapshot->>'tolerance_minor')::integer, 100) as tolerance,
      exists (select 1 from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'shortfall_cancelled') as cancelled
    from base b
  )
  select id, purpose, paid_at, processing_variance_minor,
         coalesce(processing_variance_minor < -tolerance, false) and not cancelled,
         case when cancelled then 0 else kept + line + topup - cost - stamp - fee_refunds - lost + payout_adj end
    from figures;
$$;
revoke all on function public.payment_margin_rows(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.payment_margin_rows(timestamptz, timestamptz) to service_role;
