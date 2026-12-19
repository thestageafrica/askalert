-- Migration 122: the job-quote Book button makes a full invoice, like every other payment.
--
-- "Book" on a fixed-price quote ran buyer_checkout_quote -> buyer_initiate_booking_payment, still the
-- Prompt 88 function. It writes a bare payment (purpose 'booking'): no pay number, no line items, no VAT
-- line, no expiry, no payment attempt. Two things followed:
--   1. The invoice page had nothing to show, and
--   2. initiate-payment sends a row with no pay number back to /app/payment/return/, a page that only
--      read the status and never asked the server to verify, so a payment whose webhook had not landed
--      stayed on "Checking" for good.
-- Migration 13 fixed the same thing for inspection payments. This does it for the booking payment.
--
-- The old function is kept as buyer_initiate_booking_payment_legacy. The public name:
--   * returns the buyer's open legacy payment for the booking if there is one (it may already be paid at
--     Flutterwave; it must stay confirmable, and a second payment would risk charging twice),
--   * else makes the full invoice with create_booking_payment('service_payment') when the booking is at
--     the pay stage,
--   * else falls back to the legacy function.
-- Down: supabase/rollbacks/20261211000122_booking_payment_full_invoice.down.sql

alter function public.buyer_initiate_booking_payment(uuid, text)
  rename to buyer_initiate_booking_payment_legacy;
revoke all on function public.buyer_initiate_booking_payment_legacy(uuid, text) from public, anon, authenticated;
grant execute on function public.buyer_initiate_booking_payment_legacy(uuid, text) to service_role;

create or replace function public.buyer_initiate_booking_payment(
  p_booking_id uuid,
  p_idempotency_key text default null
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

  select * into v_b from public.bookings where id = p_booking_id;
  if not found or v_b.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  -- An open payment from the old route stays the one to pay (and to confirm).
  if exists (
    select 1 from public.payments p
     where p.booking_id = p_booking_id
       and p.purpose = 'booking'
       and p.buyer_user_id = v_uid
       and p.status in ('pending', 'pending_payment', 'processing')
  ) then
    return public.buyer_initiate_booking_payment_legacy(p_booking_id, p_idempotency_key);
  end if;

  if coalesce((public.booking_payment_quote(v_b, 'service_payment')->>'ok')::boolean, false) then
    return public.create_booking_payment(p_booking_id, 'service_payment', p_idempotency_key);
  end if;

  return public.buyer_initiate_booking_payment_legacy(p_booking_id, p_idempotency_key);
end;
$$;

revoke all on function public.buyer_initiate_booking_payment(uuid, text) from public, anon;
grant execute on function public.buyer_initiate_booking_payment(uuid, text) to authenticated;
