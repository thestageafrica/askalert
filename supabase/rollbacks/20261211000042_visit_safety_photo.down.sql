-- Down for 20261211000042_visit_safety_photo. Delete the stored photos in the 'visit-photos' bucket first.
drop function if exists public.booking_vendor_arrive(uuid, text);
alter function public.booking_vendor_arrive_pre42(uuid, text) rename to booking_vendor_arrive;
grant execute on function public.booking_vendor_arrive(uuid, text) to authenticated, service_role;

drop function if exists public.booking_vendor_mark_visit_done(uuid, integer);
alter function public.booking_vendor_mark_visit_done_pre42(uuid, integer) rename to booking_vendor_mark_visit_done;
grant execute on function public.booking_vendor_mark_visit_done(uuid, integer) to authenticated, service_role;

drop function if exists public.vendor_start_booking(uuid);
alter function public.vendor_start_booking_pre42(uuid) rename to vendor_start_booking;
grant execute on function public.vendor_start_booking(uuid) to authenticated, service_role;

drop function if exists public.booking_vendor_mark_job_done(uuid, integer);
alter function public.booking_vendor_mark_job_done_pre42(uuid, integer) rename to booking_vendor_mark_job_done;
grant execute on function public.booking_vendor_mark_job_done(uuid, integer) to authenticated, service_role;

do $do$
declare
  v_def text := pg_get_functiondef('public.booking_propose_visit_change(uuid, timestamptz, text)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def, 's.reschedule_limit and not (v_role = ''buyer'' and public.visit_photo_late(b.id)) then', 's.reschedule_limit then');
  v_new := replace(v_new, 'reschedule_cutoff_hours) < timezone(''utc'', now()) and not (v_role = ''buyer'' and public.visit_photo_late(b.id)) then', 'reschedule_cutoff_hours) < timezone(''utc'', now()) then');
  if v_new = v_def then raise exception 'booking_propose_visit_change not patched'; end if;
  execute v_new;
end
$do$;
drop function if exists public.visit_photo_late(uuid);

drop function if exists public.process_booking_timers();
alter function public.process_booking_timers_pre42() rename to process_booking_timers;
grant execute on function public.process_booking_timers() to service_role;

drop function if exists public.admin_review_visit_photo(uuid, text, boolean);
drop function if exists public.admin_override_visit_photo(uuid, text);
drop function if exists public.admin_set_visit_photo_rule(text, text, text);
drop function if exists public.admin_set_visit_photo_settings(jsonb);
drop function if exists public.admin_visit_photo_desk();
drop function if exists public.process_visit_photo_timers();
drop function if exists public.visit_photo_gate(uuid);
drop function if exists public.buyer_decide_missing_photo(uuid, text);
drop function if exists public.buyer_respond_visit_photo(uuid, boolean);
drop function if exists public.visit_photo_cancel(uuid, text, text);
drop function if exists public.visit_photo_view(uuid);
drop function if exists public.record_visit_photo_scan(uuid, boolean);
drop function if exists public.vendor_submit_visit_photo(uuid);
drop function if exists public.vendor_start_visit_photo(uuid, text, boolean, boolean);
drop function if exists public.get_visit_check(uuid);
drop function if exists public.visit_photo_notify(uuid, text, text, uuid, text);
drop function if exists public.visit_photo_ok(uuid);
drop function if exists public.visit_photo_required(uuid);
drop policy if exists visit_photos_vendor_insert on storage.objects;
drop function if exists public.can_upload_visit_photo(text);
delete from public.whatsapp_templates where name = 'askalert_visit_photo_ready' and status = 'draft';
drop table if exists public.visit_photo_notices;
drop table if exists public.visit_photo_exceptions;
drop table if exists public.visit_safety_checks;
drop table if exists public.visit_photo_settings;
delete from public.notification_templates where event_key like 'visit\_photo\_%';
alter table public.catalog_service_rules drop column if exists visit_safety_check;
