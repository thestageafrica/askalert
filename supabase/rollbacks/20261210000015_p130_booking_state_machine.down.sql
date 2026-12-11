-- Rollback for 20261210000015_p130_booking_state_machine.sql

-- Remove pg_cron job
do $outer$
begin
  perform cron.unschedule('askalert-booking-timers');
exception when others then null;
end;
$outer$;

-- Drop triggers on bookings
drop trigger if exists bookings_vendor_chosen_event on public.bookings;
drop trigger if exists bookings_default_stage_plan on public.bookings;
drop function if exists public.bookings_vendor_chosen_event();
drop function if exists public.bookings_default_stage_plan();

-- Drop functions (most-dependent first)
drop function if exists public.process_booking_timers();
drop function if exists public.get_booking_plan(uuid);
drop function if exists public.booking_cancel(uuid, integer, text);
drop function if exists public.booking_dispute(uuid, integer, text);
drop function if exists public.booking_buyer_confirm_job_done(uuid, integer);
drop function if exists public.booking_vendor_mark_job_done(uuid, integer);
drop function if exists public.booking_payment_applied_advance(uuid, integer, text, integer, text);
drop function if exists public.booking_buyer_decline_job_price(uuid, integer, text);
drop function if exists public.booking_buyer_accept_job_price(uuid, integer);
drop function if exists public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text);
drop function if exists public.booking_vendor_mark_visit_done(uuid, integer);
drop function if exists public.booking_fee_paid_advance(uuid, integer, integer, text);
drop function if exists public.booking_advance_stage(uuid, text, text, integer, text, integer, jsonb, text);
drop function if exists public.booking_write_event(uuid, text, text, integer, jsonb, text);
drop function if exists public.booking_initialize(uuid, text, text, integer, integer);
drop function if exists public.compute_stage_plan(text, boolean);

-- Remove booking_events table
drop table if exists public.booking_events cascade;

-- Remove columns added to inspection_bookings
alter table public.inspection_bookings
  drop column if exists booking_id;

-- Remove columns added to bookings
alter table public.bookings
  drop column if exists vendor_marked_done_at,
  drop column if exists visit_scheduled_at,
  drop column if exists stage_timestamps,
  drop column if exists inspection_booking_id,
  drop column if exists inspection_skipped_at,
  drop column if exists inspection_skipped_by,
  drop column if exists inspection_skipped,
  drop column if exists extra_total_minor,
  drop column if exists balance_minor,
  drop column if exists credited_fee_minor,
  drop column if exists job_price_minor,
  drop column if exists inspection_fee_minor,
  drop column if exists state_version,
  drop column if exists current_stage,
  drop column if exists stage_plan,
  drop column if exists inspection_policy,
  drop column if exists quote_type;

-- Restore original bookings_vendor_select policy if it existed
drop policy if exists bookings_vendor_select on public.bookings;

-- Remove seeded notification templates for booking events
delete from public.notification_templates
where event_key in (
  'booking_initialized',
  'booking_job_price_ready',
  'booking_vendor_marked_done',
  'booking_job_price_sent',
  'booking_job_confirmed_done',
  'booking_job_auto_confirmed',
  'inspection_fee_reminder',
  'booking_disputed',
  'booking_cancelled'
);
