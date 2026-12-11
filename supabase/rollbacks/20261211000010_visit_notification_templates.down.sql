-- Removes the visit notification templates and restores the earlier booking_visit_notify.

delete from public.notification_templates where event_key in (
  'visit_time_set', 'visit_change_requested', 'visit_rescheduled', 'visit_change_declined', 'buyer_ready',
  'vendor_arrived', 'visit_vendor_no_show', 'visit_buyer_no_show', 'visit_no_evidence', 'visit_conflict'
);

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
        jsonb_build_object('booking_id', p_booking_id), null, p_dedupe || ':b', p_booking_id::text, null);
    end if;
    if p_to_role in ('vendor', 'both') then
      perform public.notify(b.vendor_user_id::text, 'vendor', p_event_key,
        jsonb_build_object('booking_id', p_booking_id), null, p_dedupe || ':v', p_booking_id::text, null);
    end if;
  exception when others then
    null; -- A notification problem never blocks the booking.
  end;
end;
$$;
revoke all on function public.booking_visit_notify(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.booking_visit_notify(uuid, text, text, text) to service_role;
