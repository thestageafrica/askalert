-- =============================================================================
-- Visit reminders on WhatsApp for the later offsets, and the new templates (draft until Meta approves).
--  * 1 hour before and at the visit time: the existing inspection reminder template (buyer and vendor).
--  * 30 minutes after, when nobody has checked in: askalert_visit_late_buyer / askalert_visit_late_vendor.
--  * The in-app and push reminders are unchanged. The 24h and 2h WhatsApp reminders were already there.
--  * Every one of these goes through the reminder gate (migration 25): plan check, free allowance,
--    vendor allowance and caps, quiet hours, one decision per event.
--  * askalert_bank_changed is registered as a draft for Meta review. Nothing sends it yet.
-- Down: supabase/rollbacks/20261211000029_visit_reminders_whatsapp.down.sql
-- =============================================================================

insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values,
  audience, notification_event, plan_requirement, status
) values
(
  'askalert_visit_late_buyer', 'en', 'UTILITY',
  'Hi {{name}}, {{vendor_first_name}} has not checked in yet for your {{service}} inspection set for {{visit_time}}. You can ask them where they are on AskAlert chat. Nothing is cancelled automatically.',
  array['name','vendor_first_name','service','visit_time'],
  '[{"type":"url","text":"Open request","url":"https://www.askalert.com/app/requests"}]'::jsonb,
  '{"name":"Ada","vendor_first_name":"Chidi","service":"AC servicing","visit_time":"10:00 AM"}'::jsonb,
  'buyer', 'visit_late_buyer', null, 'draft'
),
(
  'askalert_visit_late_vendor', 'en', 'UTILITY',
  'Hi {{name}}, the buyer is waiting for your {{service}} inspection that was set for {{visit_time}}. Please check in on AskAlert, or message the buyer to say when you will arrive.',
  array['name','service','visit_time'],
  '[{"type":"url","text":"Open booking","url":"https://www.askalert.com/vendor/bookings"}]'::jsonb,
  '{"name":"Chidi","service":"AC servicing","visit_time":"10:00 AM"}'::jsonb,
  'vendor', 'visit_late_vendor', null, 'draft'
),
(
  'askalert_bank_changed', 'en', 'UTILITY',
  'Hi {{name}}, the payout account on your AskAlert profile was changed to one ending {{last4}}. Payouts are paused until {{until}} as a safety check. If this was not you, open AskAlert now to review it.',
  array['name','last4','until'],
  '[{"type":"url","text":"Review account","url":"https://www.askalert.com/vendor/account/payout"}]'::jsonb,
  '{"name":"Chidi","last4":"4821","until":"14 Dec, 10:00 AM"}'::jsonb,
  'vendor', 'bank_changed', null, 'draft'
)
on conflict (name, language_code) do nothing;

-- ---------------------------------------------------------------------------
-- The booking events that WhatsApp turns into messages. Same window and conditions as the in-app
-- reminders: a visit that is booked, not under review, within an hour of the time.
-- ---------------------------------------------------------------------------
create or replace function public.process_visit_reminders_wa()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  b       record;
  o       record;
  v_now   timestamptz := timezone('utc', now());
  v_t     timestamptz;
  v_epoch text;
  v_n     integer := 0;
begin
  for b in
    select bk.id, bk.visit_scheduled_at, bk.arrived_at
      from public.bookings bk
     where bk.current_stage = 'visit' and bk.visit_scheduled_at is not null
       and bk.visit_scheduled_at - interval '2 hours' <= v_now
       and bk.visit_scheduled_at + interval '2 hours' > v_now
       and not exists (select 1 from public.visit_cases c where c.booking_id = bk.id and c.status = 'open')
  loop
    v_epoch := extract(epoch from b.visit_scheduled_at)::bigint::text;
    for o in
      select * from (values ('visit_reminder_1h', -60, false), ('visit_reminder_start', 0, true),
                            ('visit_reminder_late', 30, true)) as t(key, mins, only_if_not_arrived)
    loop
      v_t := b.visit_scheduled_at + make_interval(mins => o.mins);
      continue when v_now < v_t or v_now >= v_t + interval '60 minutes';
      continue when o.only_if_not_arrived and b.arrived_at is not null;
      begin
        if public.booking_write_event(b.id, o.key, 'system', null, '{}'::jsonb,
             'visit_rem_wa:' || b.id::text || ':' || v_epoch || ':' || o.key) then
          v_n := v_n + 1;
        end if;
      exception when others then
        null; -- One failed reminder never stops the others.
      end;
    end loop;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.process_visit_reminders_wa() from public, anon, authenticated;
grant execute on function public.process_visit_reminders_wa() to service_role;

alter function public.process_booking_timers() rename to process_booking_timers_pre29;
revoke all on function public.process_booking_timers_pre29() from public, anon, authenticated;
grant execute on function public.process_booking_timers_pre29() to service_role;

create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.process_booking_timers_pre29();
  perform public.process_visit_reminders_wa();
end;
$$;
revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;
