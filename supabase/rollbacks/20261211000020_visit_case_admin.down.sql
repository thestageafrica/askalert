-- Rollback of 20261211000020_visit_case_admin.sql
create or replace function public.booking_open_visit_case(p_booking_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  b    public.bookings;
  v_id uuid;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.current_stage <> 'visit' then
    return null;
  end if;
  insert into public.visit_cases (booking_id, reason, evidence)
  values (p_booking_id, p_reason, jsonb_build_object(
    'visit_scheduled_at', b.visit_scheduled_at, 'arrived_at', b.arrived_at,
    'arrival_proof', b.arrival_proof, 'buyer_ready_at', b.buyer_ready_at))
  on conflict (booking_id) where status = 'open' do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;

  -- The vendor payout waits for the admin's decision.
  update public.payouts set frozen = true where booking_id = p_booking_id and status = 'pending';

  perform public.booking_write_event(p_booking_id, 'visit_case_opened', 'system', null,
    jsonb_build_object('reason', p_reason), 'visit_case:' || v_id::text);

  begin
    perform public.notify(b.buyer_user_id::text, 'buyer', 'visit_under_review',
      jsonb_build_object('booking_id', p_booking_id), '/app/requests/', 'visit_case_b:' || v_id::text, p_booking_id::text, null);
    perform public.notify(b.vendor_user_id::text, 'vendor', 'visit_under_review',
      jsonb_build_object('booking_id', p_booking_id), '/vendor/bookings/', 'visit_case_v:' || v_id::text, p_booking_id::text, null);
    perform public.notify_admins(
      'system', 'A visit was not confirmed',
      'An inspection visit was not confirmed in time. Contact both sides and decide what happens next.',
      'booking', p_booking_id::text, '/admin/requests/',
      'visit_case_admin:' || v_id::text, 'all', null, 'admin_operations');
  exception when others then
    null; -- A notification problem never stops the case from opening.
  end;
  return v_id;
end;
$$;

create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.process_booking_timers_pre19();
  perform public.close_visit_cases();
  perform public.process_visit_reminders();
end;
$$;

drop function if exists public.remind_open_visit_cases();
drop function if exists public.admin_accept_visit_recommendation(uuid, text, boolean);
drop function if exists public.admin_resolve_visit_case(uuid, text, integer, text, boolean);
drop function if exists public.admin_list_visit_cases(text);
drop function if exists public.visit_case_recommendation(uuid);
delete from public.notification_templates where event_key like 'visit_resolved_%' or event_key = 'visit_case_waiting';
alter table public.visit_cases
  drop column if exists recommendation, drop column if exists decision, drop column if exists decision_amount_minor,
  drop column if exists decision_note, drop column if exists decided_by, drop column if exists decided_at,
  drop column if exists add_strike;
