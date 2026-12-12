-- Rollback of 20261211000019_visit_review_cases.sql
create or replace function public.booking_vendor_arrive(
  p_booking_id uuid,
  p_code       text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  b      public.bookings;
  s      public.booking_policy_settings;
  v_now  timestamptz := timezone('utc', now());
  v_code text;
  v_proof text := 'vendor_only';
  v_late boolean;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if b.current_stage <> 'visit' then raise exception 'wrong_stage' using errcode = '22023'; end if;
  if b.visit_scheduled_at is null then raise exception 'no_visit_time' using errcode = '22023'; end if;
  if b.noshow_outcome is not null then raise exception 'visit_closed' using errcode = '22023'; end if;
  if b.arrived_at is not null then
    return jsonb_build_object('ok', true, 'idempotent', true, 'proof', b.arrival_proof);
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  if v_now < b.visit_scheduled_at - make_interval(mins => s.checkin_opens_minutes) then
    return jsonb_build_object('ok', false, 'status', 'too_early');
  end if;

  if nullif(btrim(coalesce(p_code, '')), '') is not null then
    if b.arrival_attempts >= s.arrival_code_tries then
      return jsonb_build_object('ok', false, 'status', 'locked');
    end if;
    select ib.check_in_code into v_code from public.inspection_bookings ib where ib.id = b.inspection_booking_id;
    if btrim(p_code) is distinct from v_code then
      update public.bookings set arrival_attempts = arrival_attempts + 1 where id = p_booking_id;
      return jsonb_build_object('ok', false, 'status', 'wrong_code',
        'tries_left', greatest(s.arrival_code_tries - b.arrival_attempts - 1, 0));
    end if;
    v_proof := 'code';
  end if;

  v_late := v_now > b.visit_scheduled_at + make_interval(mins => s.checkin_grace_minutes);
  update public.bookings
     set arrived_at = v_now, arrival_proof = v_proof, state_version = state_version + 1
   where id = p_booking_id;
  perform public.booking_write_event(p_booking_id, 'vendor_arrived', 'vendor', null,
    jsonb_build_object('proof', v_proof, 'late', v_late),
    'arrive:' || p_booking_id::text || ':' || extract(epoch from b.visit_scheduled_at)::bigint::text);
  perform public.booking_visit_notify(p_booking_id, 'vendor_arrived', 'buyer',
    'arrive:' || p_booking_id::text || ':' || extract(epoch from b.visit_scheduled_at)::bigint::text);
  return jsonb_build_object('ok', true, 'proof', v_proof, 'late', v_late);
end;
$$;

create or replace function public.booking_resolve_noshow(p_booking_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
  s public.booking_policy_settings;
  v_now      timestamptz := timezone('utc', now());
  v_deadline timestamptz;
  v_outcome  text;
  v_arrived_on_time boolean;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.current_stage <> 'visit' or b.visit_scheduled_at is null or b.noshow_outcome is not null then
    return null;
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  v_deadline := b.visit_scheduled_at + make_interval(mins => s.checkin_grace_minutes);
  if v_now < v_deadline then return null; end if;

  v_arrived_on_time := b.arrived_at is not null and b.arrived_at <= v_deadline;
  if v_arrived_on_time and b.arrival_proof = 'code' then
    return null; -- both sides were there; the visit goes ahead
  end if;

  v_outcome := case
    when v_arrived_on_time and b.buyer_ready_at is null then 'buyer_no_show'
    when v_arrived_on_time then 'conflict'
    when b.buyer_ready_at is not null then 'vendor_no_show'
    else 'no_evidence' end;

  update public.bookings
     set noshow_outcome = v_outcome, noshow_decided_at = v_now,
         noshow_review_until = case when v_outcome = 'vendor_no_show' then null
                                    else v_now + make_interval(days => s.noshow_review_days) end,
         state_version = state_version + 1
   where id = p_booking_id;

  perform public.booking_write_event(p_booking_id, 'visit_' || v_outcome, 'system', null,
    jsonb_build_object('arrived_at', b.arrived_at, 'proof', b.arrival_proof, 'buyer_ready_at', b.buyer_ready_at),
    'noshow:' || p_booking_id::text);

  if v_outcome = 'buyer_no_show' then
    -- The vendor keeps the fee less AskAlert's commission (the payout already reflects that).
    perform public.booking_advance_stage(
      p_booking_id, 'cancelled', 'system', (select state_version from public.bookings where id = p_booking_id),
      'booking_cancelled', null, jsonb_build_object('rule', 'buyer_no_show'), 'noshow_cancel:' || p_booking_id::text);
  else
    perform public.booking_refund_fee(p_booking_id,
      case when v_outcome = 'vendor_no_show' then 'vendor_no_show' else 'visit_unresolved' end,
      case when v_outcome = 'vendor_no_show' then 'The vendor did not check in' else 'No clear check-in evidence' end);
    if v_outcome = 'vendor_no_show' then
      perform public.booking_add_vendor_strike(p_booking_id, 'vendor_no_show');
      perform public.booking_write_event(p_booking_id, 'priority_rebook_offered', 'system', null, '{}',
        'rebook:' || p_booking_id::text);
    end if;
    if (select current_stage from public.bookings where id = p_booking_id) not in ('cancelled', 'expired') then
      perform public.booking_advance_stage(
        p_booking_id, 'cancelled', 'system', (select state_version from public.bookings where id = p_booking_id),
        'booking_cancelled', null, jsonb_build_object('rule', v_outcome), 'noshow_cancel:' || p_booking_id::text);
    end if;
  end if;

  if v_outcome in ('no_evidence', 'conflict', 'buyer_no_show') then
    perform public.notify_admins('system', 'A visit outcome needs review',
      'A missed visit was decided from the check-in records. You can review it within the review window.',
      'booking', p_booking_id::text, '/admin/requests/',
      'noshow_review:' || p_booking_id::text, 'all', null, 'admin_operations');
  end if;
  perform public.booking_visit_notify(p_booking_id, 'visit_' || v_outcome, 'both', 'noshow_n:' || p_booking_id::text);
  return v_outcome;
end;
$$;

create or replace function public.vendor_list_bookings()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb)
    into v_rows
  from (
    select
      coalesce(b.scheduled_at, b.created_at) as sort_at,
      jsonb_build_object(
        'id', b.id,
        'kind', 'booking',
        'mission_id', b.mission_id,
        'offer_id', b.offer_id,
        'request_id', m.request_id,
        'status', b.status::text,
        'total_minor', b.total_minor,
        'currency', b.currency,
        'buyer_user_id', b.buyer_user_id,
        'scheduled_at', b.scheduled_at,
        'started_at', b.started_at,
        'completed_at', b.completed_at,
        'buyer_confirmed_at', b.buyer_confirmed_at,
        'slot_label', b.slot_label,
        'created_at', b.created_at,
        'summary', coalesce(
          nullif(btrim(r.need_payload->>'summary'), ''),
          nullif(btrim(r.need_payload->>'title'), ''),
          r.category_slug
        ),
        'service_slug', r.category_slug,
        'service_name', c.name,
        'visit_at', b.visit_scheduled_at,
        'visit_change_by', (select vc.proposed_by_role from public.booking_visit_changes vc where vc.booking_id = b.id and vc.status = 'requested' limit 1),
        'current_stage', b.current_stage,
        'next_action_key', public.booking_next_action_key(b.id),
        'paid_out_minor', coalesce((select sum(po.amount_minor) from public.payouts po where po.booking_id = b.id and po.status = 'paid'), 0),
        'owed_minor', coalesce((select sum(po.amount_minor) from public.payouts po where po.booking_id = b.id and po.status in ('pending', 'processing')), 0)
      ) as item
    from public.bookings b
    join public.missions m on m.id = b.mission_id
    join public.requests r on r.id = m.request_id
    left join public.categories c on c.slug = r.category_slug
    where b.vendor_user_id = v_uid

    union all

    select
      coalesce(ib.scheduled_at, ib.created_at) as sort_at,
      jsonb_build_object(
        'id', ib.id,
        'kind', 'inspection',
        'mission_id', null,
        'offer_id', null,
        'request_id', ib.request_id,
        'status', ib.state,
        'total_minor', ib.fee_minor,
        'currency', ib.currency,
        'buyer_user_id', ib.buyer_user_id,
        'scheduled_at', ib.scheduled_at,
        'started_at', null,
        'completed_at', case when ib.state in ('COMPLETED', 'WARRANTY', 'CLOSED') then ib.updated_at else null end,
        'buyer_confirmed_at', null,
        'slot_label', ib.quote->>'slotLabel',
        -- The vendor must be told the code by the buyer, so it is never sent to the vendor.
        'check_in_code', null,
        'created_at', ib.created_at,
        'summary', coalesce(
          nullif(btrim(r.need_payload->>'summary'), ''),
          nullif(btrim(r.need_payload->>'title'), ''),
          'Inspection · ' || ib.service_slug
        ),
        'service_slug', r.category_slug,
        'service_name', c.name,
        'visit_at', bk.visit_scheduled_at,
        'visit_change_by', (select vc.proposed_by_role from public.booking_visit_changes vc where vc.booking_id = bk.id and vc.status = 'requested' limit 1),
        'current_stage', bk.current_stage,
        'next_action_key', public.booking_next_action_key(bk.id),
        'paid_out_minor', coalesce((select sum(po.amount_minor) from public.payouts po where po.booking_id = bk.id and po.status = 'paid'), 0),
        'owed_minor', coalesce((select sum(po.amount_minor) from public.payouts po where po.booking_id = bk.id and po.status in ('pending', 'processing')), 0)
      ) as item
    from public.inspection_bookings ib
    join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
    left join public.requests r on r.id = ib.request_id
    left join public.categories c on c.slug = r.category_slug
    left join public.bookings bk on bk.inspection_booking_id = ib.id
    where vp.user_id = v_uid
  ) s;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

create or replace function public.admin_update_booking_policy(p_patch jsonb, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
  v_h   integer;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change booking rules' using errcode = '42501';
  end if;
  if p_patch is not null and jsonb_typeof(p_patch) = 'object' and p_patch ? 'bank_change_pause_hours' then
    v_h := (p_patch->>'bank_change_pause_hours')::integer;
    if v_h is null or v_h < 0 or v_h > 720 then
      raise exception 'patch_invalid' using errcode = '22023';
    end if;
  end if;
  v_res := public.admin_update_booking_policy_base(p_patch, p_note);
  if v_h is not null then
    update public.booking_policy_settings set bank_change_pause_hours = v_h where id = 'default';
    v_res := v_res || jsonb_build_object('bank_change_pause_hours', v_h);
  end if;
  return v_res;
end;
$$;

drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre19(uuid) rename to get_booking_plan;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

drop function if exists public.process_booking_timers();
alter function public.process_booking_timers_pre19() rename to process_booking_timers;

drop function if exists public.process_visit_reminders();
drop function if exists public.close_visit_cases();
drop function if exists public.booking_open_visit_case(uuid, text);
delete from public.notification_templates where event_key like 'visit_rem_%' or event_key = 'visit_under_review';
drop table if exists public.visit_cases;
alter table public.booking_policy_settings drop column if exists visit_silence_hours;
alter table public.booking_policy_settings alter column checkin_opens_minutes set default 30;
update public.booking_policy_settings set checkin_opens_minutes = 30 where id = 'default' and checkin_opens_minutes = 120;
