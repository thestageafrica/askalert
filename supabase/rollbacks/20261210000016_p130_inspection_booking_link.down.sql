-- Rollback for 20261210000016_p130_inspection_booking_link.sql

drop trigger if exists payments_block_plain_booking_purpose on public.payments;
drop function if exists public.payments_block_plain_booking_purpose();

drop trigger if exists inspection_bookings_sync_booking on public.inspection_bookings;
drop trigger if exists inspection_bookings_link_booking on public.inspection_bookings;
drop function if exists public.inspection_bookings_after_update();
drop function if exists public.inspection_bookings_after_insert();

-- Restore the Prompt 104 checkout (booking path first).
create or replace function public.buyer_checkout_quote(
  p_quote_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_accept jsonb;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_pay jsonb;
begin
  v_accept := public.buyer_accept_quote(p_quote_id);
  v_booking_id := (v_accept->>'booking_id')::uuid;
  v_inspection_id := (v_accept->>'inspection_booking_id')::uuid;

  if v_booking_id is not null then
    v_pay := public.buyer_initiate_booking_payment(v_booking_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  if v_inspection_id is not null then
    v_pay := public.buyer_initiate_inspection_payment(v_inspection_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  return v_accept || jsonb_build_object('payment', null);
end;
$$;

-- Remove the booking rows this migration created for inspection bookings.
-- (Their events cascade. Payments keep existing; their booking_id is set null.)
update public.inspection_bookings set booking_id = null where booking_id is not null;
delete from public.bookings where inspection_booking_id is not null and quote_type = 'inspection_first';

drop function if exists public.booking_link_inspection(uuid);
drop function if exists public.booking_report_unlinked(uuid, text, jsonb);
drop function if exists public.booking_status_for_stage(text);
drop function if exists public.booking_stage_for_inspection_state(text, boolean);
drop table if exists public.booking_migration_report;

drop trigger if exists request_events_one_payment_due on public.request_events;
drop function if exists public.request_events_one_payment_due();
