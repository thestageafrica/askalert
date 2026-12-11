-- =============================================================================
-- R5: smaller gaps.
--  1. get_booking_plan also returns the auto-confirm time and hours left.
--  2. process_booking_timers also writes job_auto_confirm_reminder once, 24h before auto-confirm.
--  3. get_payment_invoice also returns booking_id, an expired flag, the credit toward the job, the
--     vendor's receive lines (vendor only) and extra work with who approved it and the new total.
--  4. renew_expired_payment makes a fresh invoice for the same stage after one has expired.
-- The existing functions are wrapped, not copied: the old body is kept under a _base name.
-- Down: supabase/rollbacks/20261211000014_r5_smaller_gaps.down.sql
-- =============================================================================

-- 1. Plan ----------------------------------------------------------------------------
alter function public.get_booking_plan(uuid) rename to get_booking_plan_base;
revoke all on function public.get_booking_plan_base(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_base(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan  jsonb := public.get_booking_plan_base(p_booking_id);
  b       public.bookings;
  s       public.booking_policy_settings;
  v_at    timestamptz;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into s from public.booking_policy_settings where id = 'default';
  if b.current_stage = 'service' and b.vendor_marked_done_at is not null then
    v_at := b.vendor_marked_done_at + make_interval(hours => s.job_auto_confirm_hours);
  end if;
  return v_plan || jsonb_build_object(
    'auto_confirm_hours', s.job_auto_confirm_hours,
    'auto_confirm_at',    v_at,
    'auto_confirm_hours_left',
      case when v_at is null then null
           else greatest(ceil(extract(epoch from (v_at - timezone('utc', now()))) / 3600.0), 0)::integer end);
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- 2. Reminder 24h before auto-confirm -------------------------------------------------------
alter function public.process_booking_timers() rename to process_booking_timers_base;
revoke all on function public.process_booking_timers_base() from public, anon, authenticated;
grant execute on function public.process_booking_timers_base() to service_role;

create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s     public.booking_policy_settings;
  r     record;
  v_now timestamptz := timezone('utc', now());
begin
  perform public.process_booking_timers_base();
  select * into s from public.booking_policy_settings where id = 'default';
  for r in
    select b.id from public.bookings b
     where b.current_stage = 'service' and b.vendor_marked_done_at is not null
       and b.vendor_marked_done_at + make_interval(hours => s.job_auto_confirm_hours) > v_now
       and b.vendor_marked_done_at + make_interval(hours => s.job_auto_confirm_hours) - interval '24 hours' <= v_now
       and not exists (select 1 from public.claims c where c.booking_id = b.id and c.status in ('open', 'under_review'))
  loop
    perform public.booking_write_event(r.id, 'job_auto_confirm_reminder', 'system', null,
      '{}'::jsonb, 'acr:' || r.id::text);
  end loop;
end;
$$;
revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- 3. Invoice -------------------------------------------------------------------------------
alter function public.get_payment_invoice(uuid) rename to get_payment_invoice_base;
revoke all on function public.get_payment_invoice_base(uuid) from public, anon, authenticated;
grant execute on function public.get_payment_invoice_base(uuid) to service_role;

create or replace function public.get_payment_invoice(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv   jsonb := public.get_payment_invoice_base(p_payment_id);
  p       public.payments;
  b       public.bookings;
  v_aud   text := v_inv->>'audience';
  v_exp   boolean;
  v_extra jsonb := '[]'::jsonb;
  v_x     jsonb := '{}'::jsonb;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.booking_id is not null then
    select * into b from public.bookings where id = p.booking_id;
  elsif p.inspection_booking_id is not null then
    select * into b from public.bookings where inspection_booking_id = p.inspection_booking_id
     order by created_at desc limit 1;
  end if;

  v_exp := p.status = 'expired'
        or (p.status in ('pending', 'pending_payment', 'draft') and p.expires_at is not null and p.expires_at <= timezone('utc', now()))
        or (p.status = 'cancelled' and p.failed_reason in ('expired', 'amount_changed'));
  v_x := jsonb_build_object('is_expired', coalesce(v_exp, false));

  if b.id is not null then
    v_x := v_x || jsonb_build_object(
      'booking_id',          b.id,
      'job_price_minor',     b.job_price_minor,
      'credited_fee_minor',  b.credited_fee_minor,
      'extra_total_minor',   b.extra_total_minor);
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.id, 'amount_minor', c.amount_minor, 'reason', c.reason, 'status', c.status,
             'decided_at', c.decided_at,
             'approved_by', case when c.decided_by is null then null
                                 when c.decided_by = b.buyer_user_id then 'buyer' else 'admin' end,
             'new_total_minor', coalesce(b.job_price_minor, 0) + coalesce(b.extra_total_minor, 0))
           order by c.created_at), '[]'::jsonb)
      into v_extra
      from public.booking_extra_work c
     where c.booking_id = b.id and c.status in ('approved', 'paid')
       and (p.purpose <> 'change_order' or c.payment_id = p.id or c.payment_id is null);
    v_x := v_x || jsonb_build_object('extra_work', v_extra);
  end if;

  -- What the vendor receives: amount, AskAlert commission and VAT on it as separate lines.
  if v_aud = 'vendor' and p.commission_minor is not null then
    v_x := v_x || jsonb_build_object('vendor_receive', jsonb_build_object(
      'amount_minor',        p.amount_minor,
      'commission_minor',    p.commission_minor,
      'vat_minor',           coalesce(p.vat_minor, 0),
      'vendor_amount_minor', coalesce(p.vendor_amount_minor, p.amount_minor - p.commission_minor - coalesce(p.vat_minor, 0))));
  end if;
  return v_inv || v_x;
end;
$$;
revoke all on function public.get_payment_invoice(uuid) from public, anon;
grant execute on function public.get_payment_invoice(uuid) to authenticated;

-- 4. Fresh invoice after expiry --------------------------------------------------------------
create or replace function public.renew_expired_payment(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  p     public.payments;
  b     public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into p from public.payments where id = p_payment_id;
  if not found or p.buyer_user_id is distinct from v_uid then
    raise exception 'invoice_not_found' using errcode = '42501';
  end if;
  if p.purpose not in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order') then
    raise exception 'not_renewable' using errcode = '22023';
  end if;
  if p.status = 'paid' then
    raise exception 'already_paid' using errcode = '22023';
  end if;
  if p.booking_id is not null then
    select * into b from public.bookings where id = p.booking_id;
  else
    select * into b from public.bookings where inspection_booking_id = p.inspection_booking_id
     order by created_at desc limit 1;
  end if;
  if b.id is null then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  return public.create_booking_payment(b.id, p.purpose, null);
end;
$$;
revoke all on function public.renew_expired_payment(uuid) from public, anon;
grant execute on function public.renew_expired_payment(uuid) to authenticated;
