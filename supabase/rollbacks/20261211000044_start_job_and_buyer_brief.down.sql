-- Puts back the functions as they were before 20261211000044.
-- Timeline lines written for started jobs stay: they record what happened.

drop function if exists public.vendor_get_lead(uuid);
alter function public.vendor_get_lead_pre44(uuid) rename to vendor_get_lead;
revoke all on function public.vendor_get_lead(uuid) from public, anon;
grant execute on function public.vendor_get_lead(uuid) to authenticated, service_role;

drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre44(uuid) rename to get_booking_plan;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

drop function if exists public.vendor_start_booking(uuid);
alter function public.vendor_start_booking_pre44(uuid) rename to vendor_start_booking;
revoke all on function public.vendor_start_booking(uuid) from public, anon;
grant execute on function public.vendor_start_booking(uuid) to authenticated, service_role;
