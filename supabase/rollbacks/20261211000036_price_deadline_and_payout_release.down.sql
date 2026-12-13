-- Down for 20261211000036. Open price cases and goodwill records are lost: settle them first.
drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre36(uuid) rename to get_booking_plan;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

drop function if exists public.process_booking_timers();
alter function public.process_booking_timers_pre36() rename to process_booking_timers;

-- The earlier timer, including its automatic "no job price" refund.
create or replace function public.process_booking_timers_base()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_pay     record;
  v_now     timestamptz := timezone('utc', now());
  s         public.booking_policy_settings;
begin
  select * into s from public.booking_policy_settings where id = 'default';

  -- Timer 1: inspection fee not paid within 24 h → remind the buyer, then expire.
  for v_booking in
    select b.id, b.buyer_user_id, b.state_version,
           b.stage_timestamps->>'inspection_fee' as stage_entered_at
    from public.bookings b
    where b.current_stage = 'inspection_fee'
  loop
    if (v_booking.stage_entered_at::timestamptz + interval '24 hours') <= v_now
       and (v_booking.stage_entered_at::timestamptz + interval '48 hours') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'inspection_fee_reminder', 'system', null, '{}',
        'fee_reminder_24h:' || v_booking.id::text);
      perform public.notify(
        v_booking.buyer_user_id::text, 'buyer', 'inspection_fee_reminder',
        jsonb_build_object('booking_id', v_booking.id), null,
        'fee_reminder_24h:' || v_booking.id::text, v_booking.id::text, null);
    elsif (v_booking.stage_entered_at::timestamptz + interval '48 hours') <= v_now then
      perform public.booking_advance_stage(
        v_booking.id, 'expired', 'system', v_booking.state_version,
        'inspection_fee_expired', null, '{}', 'fee_expire:' || v_booking.id::text);
      perform public.notify(
        v_booking.buyer_user_id::text, 'buyer', 'booking_cancelled',
        jsonb_build_object('booking_id', v_booking.id, 'reason', 'fee_not_paid'), null,
        'fee_expire_notify:' || v_booking.id::text, v_booking.id::text, null);
    end if;
  end loop;

  -- Timer 2: visit reminders at 24 h and 2 h before the visit (events only; the
  -- messages are wired in Prompt 134).
  for v_booking in
    select b.id, b.buyer_user_id, b.vendor_profile_id, b.state_version, b.visit_scheduled_at
    from public.bookings b
    where b.current_stage = 'visit' and b.visit_scheduled_at is not null
  loop
    if (v_booking.visit_scheduled_at - interval '24 hours') <= v_now
       and (v_booking.visit_scheduled_at - interval '23 hours') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'visit_reminder_24h', 'system', null, '{}',
        'visit_rem_24h:' || v_booking.id::text || ':' || extract(epoch from v_booking.visit_scheduled_at)::bigint::text);
    end if;
    if (v_booking.visit_scheduled_at - interval '2 hours') <= v_now
       and (v_booking.visit_scheduled_at - interval '100 minutes') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'visit_reminder_2h', 'system', null, '{}',
        'visit_rem_2h:' || v_booking.id::text || ':' || extract(epoch from v_booking.visit_scheduled_at)::bigint::text);
    end if;
  end loop;

  -- Timer 2b: a visit nobody checked in for is decided from the timestamps.
  for v_booking in
    select b.id from public.bookings b
     where b.current_stage = 'visit' and b.visit_scheduled_at is not null and b.noshow_outcome is null
       and b.visit_scheduled_at + make_interval(mins => s.checkin_grace_minutes) <= v_now
  loop
    begin
      perform public.booking_resolve_noshow(v_booking.id);
    exception when others then
      perform public.notify_admins('system', 'A missed visit could not be decided',
        'The check-in timer could not decide a missed visit. Review the booking.',
        'booking', v_booking.id::text, '/admin/requests/',
        'noshow_failed:' || v_booking.id::text, 'all', null, 'admin_operations');
    end;
  end loop;

  -- Timer 3: no job price within the admin-set days after the visit → full refund
  -- of the fee, and the booking is cancelled by the refund.
  for v_booking in
    select b.id, b.stage_timestamps->>'job_price' as job_price_stage_at
    from public.bookings b
    where b.current_stage = 'job_price' and b.job_price_minor is null
  loop
    if (v_booking.job_price_stage_at::timestamptz + make_interval(days => s.no_job_price_days)) <= v_now then
      perform public.booking_write_event(
        v_booking.id, 'no_job_price_timeout', 'system', null, '{}',
        'no_price_timeout:' || v_booking.id::text);
      for v_pay in
        select p.id from public.payments p
         where p.purpose = 'inspection_fee' and p.status = 'paid'
           and (p.booking_id = v_booking.id
                or p.inspection_booking_id = (select b2.inspection_booking_id from public.bookings b2 where b2.id = v_booking.id))
      loop
        begin
          perform public.refund_booking_payment(v_pay.id, 'no_job_price', 'No job price was sent in time', null);
        exception when others then
          perform public.notify_admins(
            'system', 'A refund for a missing job price could not start',
            'The job price timer tried to refund an inspection fee and failed. Review the booking.',
            'booking', v_booking.id::text, '/admin/requests/',
            'no_price_refund_failed:' || v_booking.id::text, 'all', null, 'admin_operations');
        end;
      end loop;
    end if;
  end loop;

  -- Timer 4: auto-confirm after the admin-set hours with no dispute.
  for v_booking in
    select b.id, b.buyer_user_id, b.vendor_user_id, b.state_version, b.vendor_marked_done_at
    from public.bookings b
    where b.current_stage = 'service' and b.vendor_marked_done_at is not null
  loop
    if (v_booking.vendor_marked_done_at + make_interval(hours => s.job_auto_confirm_hours)) <= v_now then
      if not exists (
        select 1 from public.claims c
        where c.booking_id = v_booking.id and c.status in ('open', 'under_review')
      ) then
        perform public.booking_advance_stage(
          v_booking.id, 'done', 'system', v_booking.state_version,
          'job_auto_confirmed', null, jsonb_build_object('auto_confirmed', true),
          'auto_confirm:' || v_booking.id::text);
        perform public.notify(
          v_booking.buyer_user_id::text, 'buyer', 'booking_job_auto_confirmed',
          jsonb_build_object('booking_id', v_booking.id), null,
          'auto_confirm_buyer:' || v_booking.id::text, v_booking.id::text, null);
        perform public.notify(
          v_booking.vendor_user_id::text, 'vendor', 'booking_job_confirmed_done',
          jsonb_build_object('booking_id', v_booking.id), null,
          'auto_confirm_vendor:' || v_booking.id::text, v_booking.id::text, null);
      end if;
    end if;
  end loop;
end;
$$;

drop trigger if exists zz_booking_conditional_release on public.bookings;
drop trigger if exists booking_price_case_on_price on public.bookings;
drop function if exists public.booking_conditional_release();
drop function if exists public.booking_price_case_on_price();
drop function if exists public.booking_price_cases_tick();
drop function if exists public.booking_buyer_remind_price(uuid, integer);
drop function if exists public.booking_buyer_report_price(uuid, integer, text);
drop function if exists public.booking_waiting_buyer(uuid, integer);
drop function if exists public.booking_open_price_case(uuid, text);
drop function if exists public.admin_resolve_price_case(uuid, text, text);
drop function if exists public.admin_list_price_cases();
drop function if exists public.admin_settle_goodwill(uuid, text, text);
delete from public.notification_templates where event_key in (
  'job_price_reminder_vendor', 'job_price_overdue_buyer', 'job_price_overdue_vendor', 'job_price_case_buyer',
  'job_price_case_vendor', 'job_price_more_time_vendor', 'job_price_more_time_buyer');
drop table if exists public.goodwill_entries;
drop table if exists public.job_price_cases;
alter table public.booking_policy_settings
  drop column if exists conditional_payout_release, drop column if exists review_target_hours;
