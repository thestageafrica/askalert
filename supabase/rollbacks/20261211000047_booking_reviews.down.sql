-- Reviews already written are kept.
drop trigger if exists reviews_notify_vendor on public.reviews;
drop function if exists public.reviews_notify_vendor();
delete from public.notification_templates where event_key = 'review_received';

drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre47(uuid) rename to get_booking_plan;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;
