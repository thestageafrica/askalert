-- Rollback of migration 273. Prices and limits already changed stay.
drop function if exists public.get_booking_payment_summary(uuid, text);
alter function public.get_booking_payment_summary_pre273(uuid, text) rename to get_booking_payment_summary;
revoke all on function public.get_booking_payment_summary(uuid, text) from public, anon, authenticated;
grant execute on function public.get_booking_payment_summary(uuid, text) to service_role;
drop function if exists public.admin_update_booking_policy(jsonb, text);
alter function public.admin_update_booking_policy_pre273(jsonb, text) rename to admin_update_booking_policy;
revoke all on function public.admin_update_booking_policy(jsonb, text) from public, anon;
grant execute on function public.admin_update_booking_policy(jsonb, text) to authenticated, service_role;
drop function if exists public.admin_set_fee_limit(text, text, text, integer, integer, text);
alter function public.admin_set_fee_limit_pre273(text, text, text, integer, integer) rename to admin_set_fee_limit;
revoke all on function public.admin_set_fee_limit(text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_set_fee_limit(text, text, text, integer, integer) to authenticated, service_role;
drop function if exists public.admin_get_payment_prices();
drop function if exists public.admin_set_payment_price(text, integer, text);
