-- Quiet hours hold WhatsApp, push and email (21:00 to 07:00 Lagos time unless the person saved other hours in
-- notification_preferences.quiet_hours). In-app notices are never held. These are let through during quiet hours:
--   * payment_due, booking_confirmed, check_in_code and visit reminders (the buyer needs them at once), and
--   * any notice for a request the buyer acted on in the last 30 minutes (they are in the middle of it).
-- Everything else stays held. This only answers "is this one exempt?"; the senders still apply every other rule
-- (opt-out, mute, preferences, the 24-hour window, the allowlist). Down: supabase/rollbacks/20261211000112_quiet_hours_exemptions.down.sql

create or replace function public.notification_quiet_exempt(p_request_id uuid, p_buyer_user_id uuid, p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if lower(coalesce(p_kind, '')) in ('payment_due', 'booking_confirmed', 'check_in_code', 'visit_reminder') then
    return jsonb_build_object('exempt', true, 'why', 'kind');
  end if;
  -- "Acted on": an event on this request recorded under the buyer's own account in the last 30 minutes.
  if p_request_id is not null and p_buyer_user_id is not null and exists (
    select 1 from public.request_events e
     where e.request_id = p_request_id
       and e.actor = p_buyer_user_id
       and e.created_at > timezone('utc', now()) - interval '30 minutes'
  ) then
    return jsonb_build_object('exempt', true, 'why', 'recent_activity');
  end if;
  return jsonb_build_object('exempt', false, 'why', null);
end;
$$;
revoke all on function public.notification_quiet_exempt(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.notification_quiet_exempt(uuid, uuid, text) to service_role;

-- The same answer for a booking message, which knows the booking and not the request.
create or replace function public.notification_quiet_exempt_for_booking(p_booking_id uuid, p_buyer_user_id uuid, p_kind text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.notification_quiet_exempt(
    (select m.request_id from public.bookings b join public.missions m on m.id = b.mission_id where b.id = p_booking_id),
    p_buyer_user_id, p_kind);
$$;
revoke all on function public.notification_quiet_exempt_for_booking(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.notification_quiet_exempt_for_booking(uuid, uuid, text) to service_role;
