-- Rollback of migration 287. A fee already taken from a paid payout stays in the books.

drop function if exists public.vendor_list_earnings();
alter function public.vendor_list_earnings_pre287() rename to vendor_list_earnings;
revoke all on function public.vendor_list_earnings() from public, anon, authenticated;
grant execute on function public.vendor_list_earnings() to authenticated, service_role;

drop function if exists public.admin_payout_todo();
drop function if exists public.admin_set_payout_business_days(integer);
drop function if exists public.admin_mark_payout_paid_manually(uuid, text, text, integer, text);

create or replace function public.admin_mark_payout_paid_manually(p_payout_id uuid, p_reason text, p_bank_reference text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v_ref text := btrim(coalesce(p_bank_reference, ''));
  v_why text := btrim(coalesce(p_reason, ''));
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
  if char_length(v_ref) not between 3 and 60 or v_ref ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' or v_why ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' then
    raise exception 'bad_bank_reference' using errcode = '22023';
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
  end if;

  update public.payouts set manual_paid_by = auth.uid(), manual_reference = v_ref, manual_reason = left(v_why, 500) where id = p.id;
  perform public.service_mark_payout_paid(p.id, null);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_marked_paid_manually', 'payouts', p.id,
          jsonb_build_object('reason', left(v_why, 500), 'bank_reference', v_ref));
  return jsonb_build_object('ok', true, 'status', 'paid');
end;
$$;
revoke all on function public.admin_mark_payout_paid_manually(uuid, text, text) from public, anon;
grant execute on function public.admin_mark_payout_paid_manually(uuid, text, text) to authenticated, service_role;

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

do $do$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.payment_margin_rows(timestamptz, timestamptz)'::regprocedure);
  execute replace(v_def,
    '(o.method = ''transfer'' or o.manual_reference is not null or o.fee_snapshot is not null) and not public.payout_is_split(o.id)',
    'o.method = ''transfer''');
  v_def := pg_get_functiondef('public.payouts_snapshot_fee()'::regprocedure);
  execute replace(v_def, 'new.fee_snapshot is null', 'new.method = ''transfer'' and new.fee_snapshot is null');
  v_def := pg_get_functiondef('public.payout_fee_apply(uuid)'::regprocedure);
  execute replace(replace(v_def,
    'public.payout_is_split(p.id) or p.fee_snapshot is null', 'p.method is distinct from ''transfer'' or p.fee_snapshot is null'),
    'not public.payout_is_split(q.id)', 'q.method = ''transfer''');
end $do$;
update public.payouts set fee_snapshot = null where status = 'pending' and method is distinct from 'transfer';

alter table public.payouts
  drop column if exists fee_override_minor, drop column if exists fee_override_reason, drop column if exists fee_override_by;
alter table public.booking_policy_settings drop column if exists payout_business_days;
