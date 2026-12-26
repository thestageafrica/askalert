-- =============================================================================
-- Migration 287: the vendor pays the bank-transfer cost whether the payout is sent automatically or by hand, from
-- the same table. A super admin may change the fee on one payout, with a reason. Adds the business days the vendor
-- is told, and the Payouts page to-do counts.
-- Down: supabase/rollbacks/20261211000287_payout_fee_on_every_route.down.sql
-- =============================================================================

alter table public.payouts
  add column if not exists fee_override_minor integer check (fee_override_minor >= 0),
  add column if not exists fee_override_reason text,
  add column if not exists fee_override_by uuid;
alter table public.booking_policy_settings
  add column if not exists payout_business_days integer not null default 2 check (payout_business_days between 1 and 30);

-- The fee table now applies to every payout AskAlert pays, not only to transfers.
do $do$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.payouts_snapshot_fee()'::regprocedure);
  v_new := replace(v_def, 'new.method = ''transfer'' and new.fee_snapshot is null', 'new.fee_snapshot is null');
  if v_new = v_def then raise exception 'payouts_snapshot_fee did not match'; end if;
  execute v_new;
  v_def := pg_get_functiondef('public.payout_fee_apply(uuid)'::regprocedure);
  v_new := replace(replace(v_def,
    'p.method is distinct from ''transfer'' or p.fee_snapshot is null', 'public.payout_is_split(p.id) or p.fee_snapshot is null'),
    'q.method = ''transfer''', 'not public.payout_is_split(q.id)');
  if v_new = v_def or position('''transfer''' in v_new) > 0 then raise exception 'payout_fee_apply did not match'; end if;
  execute v_new;
end $do$;
update public.payouts set fee_snapshot = public.payout_fee_current_snapshot() where status = 'pending' and fee_snapshot is null;

-- The margin check counts the bank cost of every payout AskAlert paid, by transfer or by hand.
do $do$
declare
  v_def text := pg_get_functiondef('public.payment_margin_rows(timestamptz, timestamptz)'::regprocedure);
  v_new text := replace(v_def, 'o.method = ''transfer''',
    '(o.method = ''transfer'' or o.manual_reference is not null or o.fee_snapshot is not null) and not public.payout_is_split(o.id)');
begin
  if v_new = v_def then raise exception 'payment_margin_rows did not match'; end if;
  execute v_new;
end $do$;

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
  cross join lateral (select p.status in ('pending', 'processing') and p.carried_by is null and p.fee_override_minor is null
                             and p.payout_fee_minor = 0 and p.payout_fee_cost_minor = 0 and p.stamp_duty_cost_minor = 0
                             and not public.payout_is_split(p.id) as estimated) e
  cross join lateral (
    select case when e.estimated then
             (public.payout_fee_for(coalesce(p.fee_snapshot, public.payout_fee_current_snapshot()), p.amount_minor + p.carried_in_minor)->>'deducted_fee_minor')::integer
             + (public.payout_fee_for(coalesce(p.fee_snapshot, public.payout_fee_current_snapshot()), p.amount_minor + p.carried_in_minor)->>'deducted_stamp_minor')::integer
           else p.payout_fee_minor + p.stamp_duty_minor end as fee,
           e.estimated
  ) f
  where p.id = p_payout_id;
$$;

-- Paid by hand, with the fee. ------------------------------------------------------------------------
drop function public.admin_mark_payout_paid_manually(uuid, text, text);
create or replace function public.admin_mark_payout_paid_manually(
  p_payout_id uuid, p_reason text, p_bank_reference text,
  p_fee_override_minor integer default null, p_fee_reason text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v_ref text := btrim(coalesce(p_bank_reference, ''));
  v_why text := btrim(coalesce(p_reason, ''));
  v_fee_why text := btrim(coalesce(p_fee_reason, ''));
  v_table jsonb;
  v_table_fee integer;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  select * into p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if p.status = 'paid' then
    if p.manual_reference is not null then
      return jsonb_build_object('ok', true, 'idempotent', true, 'status', 'paid');
    end if;
    raise exception 'payout_already_paid' using errcode = '22023';
  end if;
  if p.status not in ('pending', 'processing') then
    raise exception 'payout_not_releasable' using errcode = '22023';
  end if;
  if public.payout_is_split(p.id) then
    raise exception 'split_payout' using errcode = '22023';
  end if;
  if p.carried_by is not null then
    raise exception 'payout_sent_with_another' using errcode = '22023';
  end if;
  if public.payout_transfer_maybe_sent(p) then
    raise exception 'transfer_already_sent' using errcode = '22023';
  end if;
  if char_length(v_why) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- A reference, never an account number: ten digits standing alone is one.
  if char_length(v_ref) not between 3 and 60 or v_ref ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' or v_why ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)'
     or v_fee_why ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' then
    raise exception 'bad_bank_reference' using errcode = '22023';
  end if;
  if p_fee_override_minor is not null and char_length(v_fee_why) < 5 then
    raise exception 'fee_reason_required' using errcode = '22023';
  end if;
  if p.frozen then
    raise exception 'payout_frozen' using errcode = '22023';
  end if;

  if p.status = 'pending' then
    if public.vendor_bank_payouts_paused(p.vendor_profile_id) then
      raise exception 'payouts_paused' using errcode = '22023';
    end if;
    if p.eligible_at is null or p.eligible_at > timezone('utc', now()) then
      raise exception 'payout_not_eligible' using errcode = '22023';
    end if;
    if not public.payout_fee_apply(p.id) then
      return jsonb_build_object('ok', true, 'status', 'pending', 'reason', 'below_minimum');
    end if;
    update public.payouts
       set status = 'processing', released_by = auth.uid(), released_at = timezone('utc', now()), failure_reason = null
     where id = p.id;
    if p.booking_id is not null then
      perform public.booking_write_event(p.booking_id, 'payout_released', 'admin', p.amount_minor,
        jsonb_build_object('stage', p.stage), 'payout_released:' || p.id::text);
    end if;
  elsif p.payout_fee_minor = 0 and p.payout_fee_cost_minor = 0 and p.stamp_duty_cost_minor = 0 then
    -- Released before the fee applied to this route.
    v_table := public.payout_fee_for(coalesce(p.fee_snapshot, public.payout_fee_current_snapshot()), (p.amount_minor + p.carried_in_minor)::bigint);
    update public.payouts
       set payout_fee_minor = (v_table->>'deducted_fee_minor')::integer, stamp_duty_minor = (v_table->>'deducted_stamp_minor')::integer,
           payout_fee_cost_minor = (v_table->>'fee_minor')::integer, stamp_duty_cost_minor = (v_table->>'stamp_duty_minor')::integer
     where id = p.id;
  end if;

  select * into p from public.payouts where id = p_payout_id;
  if p_fee_override_minor is not null then
    if p_fee_override_minor < 0 or p_fee_override_minor >= p.amount_minor + p.carried_in_minor then
      raise exception 'out_of_bounds: fee' using errcode = '22023';
    end if;
    v_table_fee := p.payout_fee_minor + p.stamp_duty_minor;
    update public.payouts
       set payout_fee_minor = p_fee_override_minor, stamp_duty_minor = 0, fee_override_minor = p_fee_override_minor,
           fee_override_reason = left(v_fee_why, 500), fee_override_by = auth.uid()
     where id = p.id;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'payout_fee_overridden', 'payouts', p.id,
            jsonb_build_object('table_fee_minor', v_table_fee, 'fee_minor', p_fee_override_minor, 'reason', left(v_fee_why, 500)));
  end if;

  update public.payouts set manual_paid_by = auth.uid(), manual_reference = v_ref, manual_reason = left(v_why, 500) where id = p.id;
  perform public.service_mark_payout_paid(p.id, null);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_marked_paid_manually', 'payouts', p.id,
          jsonb_build_object('reason', left(v_why, 500), 'bank_reference', v_ref));
  return jsonb_build_object('ok', true, 'status', 'paid');
end;
$$;
revoke all on function public.admin_mark_payout_paid_manually(uuid, text, text, integer, text) from public, anon;
grant execute on function public.admin_mark_payout_paid_manually(uuid, text, text, integer, text) to authenticated, service_role;

-- What the vendor reads. ------------------------------------------------------------------------------
alter function public.vendor_list_earnings() rename to vendor_list_earnings_pre287;
revoke all on function public.vendor_list_earnings_pre287() from public, anon, authenticated;
grant execute on function public.vendor_list_earnings_pre287() to service_role;
create or replace function public.vendor_list_earnings()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  -- The older function returns only the signed-in vendor's rows.
  v jsonb := public.vendor_list_earnings_pre287();
  v_days integer := (select payout_business_days from public.booking_policy_settings where id = 'default');
begin
  if jsonb_typeof(v) <> 'array' then
    return v;
  end if;
  return coalesce((
    select jsonb_agg(x.v || jsonb_build_object(
             'split', public.payout_is_split(p.id), 'business_days', v_days,
             'bank_reference', case when p.status = 'paid' then p.manual_reference end,
             'fee_adjusted', p.fee_override_minor is not null) order by x.n)
      from jsonb_array_elements(v) with ordinality as x(v, n)
      join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb);
end;
$$;
revoke all on function public.vendor_list_earnings() from public, anon;
grant execute on function public.vendor_list_earnings() to authenticated, service_role;

-- Payouts page. ----------------------------------------------------------------------------------------
create or replace function public.admin_payout_todo()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'released_unpaid', count(*) filter (where o.status = 'processing' and o.carried_by is null and not public.payout_is_split(o.id)),
             'oldest_released_at', min(o.released_at) filter (where o.status = 'processing' and o.carried_by is null and not public.payout_is_split(o.id)),
             'waiting_settlement', count(*) filter (where o.status = 'pending' and o.eligible_at <= timezone('utc', now())
                                                      and public.payout_awaits_settlement(o.payment_id)),
             'waiting_finish', count(*) filter (where o.status = 'pending' and (o.eligible_at is null or o.eligible_at > timezone('utc', now()))),
             'business_days', (select payout_business_days from public.booking_policy_settings where id = 'default'))
      from public.payouts o);
end;
$$;
revoke all on function public.admin_payout_todo() from public, anon;
grant execute on function public.admin_payout_todo() to authenticated, service_role;

create or replace function public.admin_set_payout_business_days(p_days integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 30 then
    raise exception 'out_of_bounds: days' using errcode = '22023';
  end if;
  update public.booking_policy_settings set payout_business_days = p_days where id = 'default';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_business_days_changed', 'booking_policy_settings', null, jsonb_build_object('days', p_days));
  return jsonb_build_object('ok', true, 'days', p_days);
end;
$$;
revoke all on function public.admin_set_payout_business_days(integer) from public, anon;
grant execute on function public.admin_set_payout_business_days(integer) to authenticated, service_role;
