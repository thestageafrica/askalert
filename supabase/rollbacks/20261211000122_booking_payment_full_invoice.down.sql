-- Rollback for migration 122: the public name goes back to the Prompt 88 function.
drop function if exists public.buyer_initiate_booking_payment(uuid, text);
alter function public.buyer_initiate_booking_payment_legacy(uuid, text) rename to buyer_initiate_booking_payment;
revoke all on function public.buyer_initiate_booking_payment(uuid, text) from public, anon;
grant execute on function public.buyer_initiate_booking_payment(uuid, text) to authenticated;
