-- =============================================================================
-- Prompt 135, notification 18: when a dispute pauses a booking's payouts, the buyer and the vendor
-- are told, once per pause, with a link to the booking. (The words in the messages say "paused".)
-- Down: supabase/rollbacks/20261211000053_payout_paused_notices.down.sql
-- =============================================================================
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('payout.held', 'vendor', 'Your payout is paused',
   'A problem was reported on this job, so the payout is paused while AskAlert looks into it. We will tell you the result.',
   '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('payout.held.buyer', 'buyer', 'Payment paused while we review',
   'Your report is being reviewed. The vendor will not be paid for this job until AskAlert has decided.',
   '/app/requests/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

create or replace function public.payouts_notify_paused()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vendor_user uuid;
  v_buyer_user  uuid;
  v_key text := 'payout_paused:' || new.booking_id::text || ':' || to_char(timezone('utc', now()), 'YYYYMMDDHH24MI');
begin
  if not (new.frozen and not old.frozen) or new.booking_id is null then
    return new;
  end if;
  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = new.vendor_profile_id;
  select b.buyer_user_id into v_buyer_user from public.bookings b where b.id = new.booking_id;
  if v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'payout.held',
      jsonb_build_object('booking_id', new.booking_id), null, v_key || ':v', new.booking_id::text, null);
  end if;
  if v_buyer_user is not null then
    perform public.notify(v_buyer_user::text, 'buyer', 'payout.held.buyer',
      jsonb_build_object('booking_id', new.booking_id), null, v_key || ':b', new.booking_id::text, null);
  end if;
  return new;
end;
$$;

drop trigger if exists payouts_notify_paused on public.payouts;
create trigger payouts_notify_paused
  after update of frozen on public.payouts
  for each row execute function public.payouts_notify_paused();
