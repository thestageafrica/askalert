drop function if exists public.renew_expired_payment(uuid);
drop function if exists public.get_payment_invoice(uuid);
alter function public.get_payment_invoice_base(uuid) rename to get_payment_invoice;
grant execute on function public.get_payment_invoice(uuid) to authenticated;
drop function if exists public.process_booking_timers();
alter function public.process_booking_timers_base() rename to process_booking_timers;
drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_base(uuid) rename to get_booking_plan;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;
