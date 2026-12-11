-- =============================================================================
-- The app's inspection pay buttons (inspection fee, job balance) still called the old
-- buyer_initiate_inspection_payment / _job_payment functions. Those make a bare payment: no pay
-- number, no line items, no VAT line, no expiry. So the invoice looked different from a plan invoice.
--
-- The old functions are kept under a _legacy name. The public names now use
-- create_booking_payment (full invoice) whenever the inspection has a booking at the right stage,
-- and fall back to the legacy function otherwise.
-- Down: supabase/rollbacks/20261211000013_inspection_payment_full_invoice.down.sql
-- =============================================================================

alter function public.buyer_initiate_inspection_payment(uuid, text)
  rename to buyer_initiate_inspection_payment_legacy;
alter function public.buyer_initiate_inspection_job_payment(uuid, text)
  rename to buyer_initiate_inspection_job_payment_legacy;

revoke all on function public.buyer_initiate_inspection_payment_legacy(uuid, text) from public, anon, authenticated;
revoke all on function public.buyer_initiate_inspection_job_payment_legacy(uuid, text) from public, anon, authenticated;
grant execute on function public.buyer_initiate_inspection_payment_legacy(uuid, text) to service_role;
grant execute on function public.buyer_initiate_inspection_job_payment_legacy(uuid, text) to service_role;

create or replace function public.buyer_initiate_inspection_payment_legacy_route(
  p_inspection_booking_id uuid,
  p_idempotency_key text,
  p_purpose text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_b   public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_b
    from public.bookings b
   where b.inspection_booking_id = p_inspection_booking_id and b.buyer_user_id = v_uid
   order by b.created_at desc
   limit 1;
  if found and coalesce((public.booking_payment_quote(v_b, p_purpose)->>'ok')::boolean, false) then
    -- Same state step the old function made when payment started.
    if p_purpose = 'inspection_fee' then
      update public.inspection_bookings
         set state = 'SCHEDULED',
             scheduled_at = coalesce(scheduled_at, timezone('utc', now()) + interval '1 day'),
             updated_at = timezone('utc', now())
       where id = p_inspection_booking_id and buyer_user_id = v_uid and state = 'ACCEPTED';
    end if;
    return public.create_booking_payment(v_b.id, p_purpose, p_idempotency_key)
           || jsonb_build_object('inspection_booking_id', p_inspection_booking_id);
  end if;
  return null;
end;
$$;
revoke all on function public.buyer_initiate_inspection_payment_legacy_route(uuid, text, text) from public, anon, authenticated;

create or replace function public.buyer_initiate_inspection_payment(
  p_inspection_booking_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
begin
  v_res := public.buyer_initiate_inspection_payment_legacy_route(p_inspection_booking_id, p_idempotency_key, 'inspection_fee');
  if v_res is not null then
    return v_res;
  end if;
  return public.buyer_initiate_inspection_payment_legacy(p_inspection_booking_id, p_idempotency_key);
end;
$$;
revoke all on function public.buyer_initiate_inspection_payment(uuid, text) from public, anon;
grant execute on function public.buyer_initiate_inspection_payment(uuid, text) to authenticated;

create or replace function public.buyer_initiate_inspection_job_payment(
  p_inspection_booking_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
begin
  v_res := public.buyer_initiate_inspection_payment_legacy_route(p_inspection_booking_id, p_idempotency_key, 'inspection_balance');
  if v_res is not null then
    return v_res;
  end if;
  return public.buyer_initiate_inspection_job_payment_legacy(p_inspection_booking_id, p_idempotency_key);
end;
$$;
revoke all on function public.buyer_initiate_inspection_job_payment(uuid, text) from public, anon;
grant execute on function public.buyer_initiate_inspection_job_payment(uuid, text) to authenticated;
