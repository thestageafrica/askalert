drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre33(uuid) rename to get_booking_plan;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;
drop function if exists public.get_request_booking_id(uuid);
alter function public.get_request_booking_id_by_request(uuid) rename to get_request_booking_id;
grant execute on function public.get_request_booking_id(uuid) to authenticated, service_role;
