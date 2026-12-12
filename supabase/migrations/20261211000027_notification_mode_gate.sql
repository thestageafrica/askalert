-- =============================================================================
-- No notification enters the wrong mode.
--  * notifications.mode used to default to 'buyer', so every older function that inserted a row
--    without a mode (new lead, buyer reply, quote accepted, visit checked...) put a vendor's
--    notification in the same person's buyer feed.
--  * The default is gone. A row with no mode now gets one from where it points and what it is: a
--    /vendor/ link or a vendor event is vendor, everything else is buyer. A buyer row that points at
--    /vendor/ is moved to vendor. An explicit vendor or account mode is never changed.
--  * notify_vendor_booking_event writes vendor explicitly.
--  * Rows already in the wrong feed are moved.
-- Down: supabase/rollbacks/20261211000027_notification_mode_gate.down.sql
-- =============================================================================

create or replace function public.notifications_set_mode()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_vendor_url boolean := coalesce(new.url ~ '^/vendor(/|$)', false);
  v_vendor_evt boolean := new.event_type ~ '^(vendor|inspection_assigned|inspection_reassigned|lead_)'
                          or new.event_type in ('quote_accepted', 'quote_reopened', 'lead_reopened', 'new_lead');
begin
  if new.mode is null then
    new.mode := case when v_vendor_url or v_vendor_evt then 'vendor' else 'buyer' end;
  elsif new.mode = 'buyer' and v_vendor_url then
    new.mode := 'vendor';
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_set_mode on public.notifications;
create trigger notifications_set_mode
  before insert on public.notifications
  for each row execute function public.notifications_set_mode();

alter table public.notifications alter column mode drop default;

create or replace function public.notify_vendor_booking_event(
  p_vendor_user_id uuid,
  p_event_type     text,
  p_title          text,
  p_body           text,
  p_url            text,
  p_data           jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_vendor_user_id is null then
    return;
  end if;
  insert into public.notifications (user_id, event_type, title, body, url, data, mode)
  values (
    p_vendor_user_id::text,
    p_event_type,
    p_title,
    p_body,
    coalesce(p_url, '/vendor/bookings/'),
    coalesce(p_data, '{}'::jsonb),
    'vendor'
  );
end;
$$;

update public.notifications
   set mode = 'vendor'
 where mode = 'buyer' and url ~ '^/vendor(/|$)';
