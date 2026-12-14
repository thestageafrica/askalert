-- Puts back the functions as they were before 20261211000045.

drop function if exists public.admin_visit_photo_log(text, integer);

update public.notification_templates set title_tmpl = 'Inspection in 24 hours' where event_key = 'visit_rem_vendor_m1440';
update public.notification_templates set title_tmpl = 'Your inspection is in 24 hours' where event_key = 'visit_rem_buyer_m1440';

drop function if exists public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb);
alter function public.booking_wa_apply_pre45(uuid, uuid, text, integer, text, jsonb) rename to booking_wa_apply;
revoke all on function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) to service_role;

drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre45(uuid) rename to get_booking_plan;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

drop function if exists public.booking_vendor_mark_visit_done(uuid, integer);
alter function public.booking_vendor_mark_visit_done_pre45(uuid, integer) rename to booking_vendor_mark_visit_done;
revoke all on function public.booking_vendor_mark_visit_done(uuid, integer) from public, anon;
grant execute on function public.booking_vendor_mark_visit_done(uuid, integer) to authenticated, service_role;

update public.booking_policy_settings set require_arrival_before_visit_done = false where id = 'default';
