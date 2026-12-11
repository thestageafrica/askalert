-- =============================================================================
-- R2 fix: in-app and push notifications for the visit events.
-- notify() needs a template for every event key. The visit events of 20261211000008 had none, so
-- the call failed quietly and nobody was told about a reschedule request.
-- Each person is sent to the right screen: the buyer to their requests, the vendor to bookings.
-- Down: supabase/rollbacks/20261211000010_visit_notification_templates.down.sql
-- =============================================================================

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('visit_time_set', null, 'Visit time set',
   'A visit time has been set. Open the booking to see it.',
   '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_change_requested', null, 'Reschedule requested',
   'A new visit time was suggested. Open the booking to accept it or keep the current time.',
   '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_rescheduled', null, 'Visit time changed',
   'The visit time was changed. Open the booking to see the new time.',
   '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_change_declined', null, 'Reschedule declined',
   'The current visit time stays. Open the booking for details.',
   '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('buyer_ready', null, 'The buyer is ready',
   'The buyer says they are ready for the visit.',
   '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('vendor_arrived', null, 'The vendor has arrived',
   'The vendor checked in for the visit.',
   '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_vendor_no_show', null, 'The visit did not happen',
   'The vendor did not check in on time. You will get your payment back in full. Open the booking for the next step.',
   '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_buyer_no_show', null, 'The visit was missed',
   'The buyer was not there for the visit. Open the booking for details.',
   '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_no_evidence', null, 'The visit is being checked',
   'Nobody checked in for the visit. The payment is returned in full and the booking is under review.',
   '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_conflict', null, 'The visit is being checked',
   'The check-in records for the visit do not agree. The booking is under review.',
   '/app/requests/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

create or replace function public.booking_visit_notify(
  p_booking_id uuid, p_event_key text, p_to_role text, p_dedupe text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then return; end if;
  begin
    if p_to_role in ('buyer', 'both') then
      perform public.notify(b.buyer_user_id::text, 'buyer', p_event_key,
        jsonb_build_object('booking_id', p_booking_id), '/app/requests/', p_dedupe || ':b', p_booking_id::text, null);
    end if;
    if p_to_role in ('vendor', 'both') then
      perform public.notify(b.vendor_user_id::text, 'vendor', p_event_key,
        jsonb_build_object('booking_id', p_booking_id), '/vendor/bookings/', p_dedupe || ':v', p_booking_id::text, null);
    end if;
  exception when others then
    -- A notification problem never blocks the booking. Only the event and the error code are logged.
    raise warning 'booking_visit_notify failed: % %', p_event_key, sqlstate;
  end;
end;
$$;
revoke all on function public.booking_visit_notify(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.booking_visit_notify(uuid, text, text, text) to service_role;
