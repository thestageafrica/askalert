drop function if exists public.process_booking_timers();
alter function public.process_booking_timers_pre29() rename to process_booking_timers;
drop function if exists public.process_visit_reminders_wa();
delete from public.whatsapp_templates where name in ('askalert_visit_late_buyer', 'askalert_visit_late_vendor', 'askalert_bank_changed') and status = 'draft';
