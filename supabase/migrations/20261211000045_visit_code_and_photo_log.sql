-- A visit is done only after the buyer's code, and admin can look back at every visit photo.
--
-- 1. The check-in gate is switched on and now means the buyer's code: a vendor cannot mark a
--    visit done without it, in the app or in WhatsApp.
-- 2. The vendor can send the code in WhatsApp.
-- 3. The 24 hour reminder says "24 hours or less": a visit booked the same day is closer than that.
-- 4. A log of visit photos for admin: the photo, the job, the buyer and the vendor.

update public.booking_policy_settings
   set require_arrival_before_visit_done = true
 where id = 'default';

-- ---------------------------------------------------------------------------
-- Visit done needs the code
-- ---------------------------------------------------------------------------

alter function public.booking_vendor_mark_visit_done(uuid, integer) rename to booking_vendor_mark_visit_done_pre45;
revoke all on function public.booking_vendor_mark_visit_done_pre45(uuid, integer) from public, anon, authenticated;
grant execute on function public.booking_vendor_mark_visit_done_pre45(uuid, integer) to service_role;

create or replace function public.booking_vendor_mark_visit_done(p_booking_id uuid, p_state_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b      public.bookings;
  v_gate boolean;
begin
  select * into b from public.bookings where id = p_booking_id;
  select require_arrival_before_visit_done into v_gate from public.booking_policy_settings where id = 'default';
  -- No check-in at all is refused further in. This stops a check-in made without the code.
  if coalesce(v_gate, false) and b.vendor_user_id = auth.uid() and b.current_stage = 'visit'
     and b.arrived_at is not null and b.arrival_proof is distinct from 'code' then
    raise exception 'code_required' using errcode = '22023';
  end if;
  return public.booking_vendor_mark_visit_done_pre45(p_booking_id, p_state_version);
end;
$$;
revoke all on function public.booking_vendor_mark_visit_done(uuid, integer) from public, anon;
grant execute on function public.booking_vendor_mark_visit_done(uuid, integer) to authenticated, service_role;

alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre45;
revoke all on function public.get_booking_plan_pre45(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre45(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan jsonb := public.get_booking_plan_pre45(p_booking_id);
  b      public.bookings;
  v_gate boolean;
begin
  select * into b from public.bookings where id = p_booking_id;
  select require_arrival_before_visit_done into v_gate from public.booking_policy_settings where id = 'default';
  -- Checked in without the code: the next thing to do is add it, not to finish the visit.
  if v_plan->>'caller_role' = 'vendor' and (coalesce(v_gate, false) or b.visit_only)
     and b.current_stage = 'visit' and b.arrived_at is not null and b.arrival_proof is distinct from 'code'
     and v_plan->'next_action'->>'key' = 'vendor_confirm_visit' then
    v_plan := v_plan || jsonb_build_object('next_action', jsonb_build_object(
      'key', 'vendor_arrive', 'visit_at', b.visit_scheduled_at, 'secondary', '[]'::jsonb));
  end if;
  return v_plan;
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The code by WhatsApp
-- ---------------------------------------------------------------------------

alter function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) rename to booking_wa_apply_pre45;
revoke all on function public.booking_wa_apply_pre45(uuid, uuid, text, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.booking_wa_apply_pre45(uuid, uuid, text, integer, text, jsonb) to service_role;

create or replace function public.booking_wa_apply(
  p_user_id       uuid,
  p_booking_id    uuid,
  p_action        text,
  p_state_version integer,
  p_token_hash    text,
  p_input         jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b        public.bookings;
  v_code   text := btrim(coalesce(p_input->>'code', ''));
  v_arrive jsonb;
  v_result jsonb;
begin
  if p_action <> 'vendor_arrive' then
    return public.booking_wa_apply_pre45(p_user_id, p_booking_id, p_action, p_state_version, p_token_hash, p_input);
  end if;

  select * into b from public.bookings where id = p_booking_id;
  if not found then
    return jsonb_build_object('status', 'error', 'code', 'booking_not_found');
  end if;
  if p_user_id is distinct from b.vendor_user_id then
    return jsonb_build_object('status', 'error', 'code', 'not_authorised');
  end if;
  if exists (select 1 from public.booking_wa_taps where token_hash = p_token_hash) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if b.state_version <> p_state_version then
    return jsonb_build_object('status', 'stale', 'state_version', b.state_version);
  end if;
  if v_code !~ '^[0-9]{4}$' then
    return jsonb_build_object('status', 'needs_input', 'prompt', 'visit_code');
  end if;

  perform public.booking_wa_as(p_user_id);
  begin
    v_arrive := public.booking_vendor_arrive(p_booking_id, v_code);
  exception when others then
    if sqlerrm like '%wrong_stage%' then
      return jsonb_build_object('status', 'stale', 'state_version', b.state_version);
    end if;
    return jsonb_build_object('status', 'error', 'code', coalesce(nullif(split_part(sqlerrm, ' ', 1), ''), 'failed'));
  end;

  if not coalesce((v_arrive->>'ok')::boolean, false) then
    return case v_arrive->>'status'
      when 'wrong_code' then jsonb_build_object('status', 'wrong_code', 'tries_left', v_arrive->'tries_left')
      when 'locked' then jsonb_build_object('status', 'code_locked')
      when 'too_early' then jsonb_build_object('status', 'too_early')
      else jsonb_build_object('status', 'error', 'code', 'failed') end;
  end if;

  v_result := jsonb_build_object('status', 'checked_in');
  insert into public.booking_wa_taps (token_hash, booking_id, user_id, action, result)
  values (p_token_hash, p_booking_id, p_user_id, p_action, v_result)
  on conflict (token_hash) do nothing;
  return v_result;
end;
$$;
revoke all on function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Reminder wording
-- ---------------------------------------------------------------------------

update public.notification_templates
   set title_tmpl = 'Inspection in 24 hours or less'
 where event_key = 'visit_rem_vendor_m1440';
update public.notification_templates
   set title_tmpl = 'Your inspection is in 24 hours or less'
 where event_key = 'visit_rem_buyer_m1440';

-- ---------------------------------------------------------------------------
-- Visit photo log
-- ---------------------------------------------------------------------------

-- The photo itself is opened through the visit-photo function, which records who looked.
-- The row stays after the image is deleted, so the record of who came is kept.
create or replace function public.admin_visit_photo_log(p_search text default null, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_rows   jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(x.item order by x.created_at desc), '[]'::jsonb) into v_rows
    from (
      select c.created_at, jsonb_build_object(
        'check_id', c.id,
        'booking_id', c.booking_id,
        'request_ref', r.request_ref,
        'service', public.booking_service_label(b.id),
        'booking_stage', b.current_stage,
        'visit_kind', c.visit_kind,
        'visit_at', c.visit_at,
        'inspection_fee_minor', b.inspection_fee_minor,
        'job_price_minor', b.job_price_minor,
        'buyer_name', (select p.display_name from public.profiles p where p.id = b.buyer_user_id),
        'vendor_name', vp.display_name,
        'visitor_first_name', c.visitor_first_name,
        'is_owner', c.is_owner,
        'status', c.status,
        'taken_at', coalesce(c.captured_at, c.created_at),
        'buyer_response_at', c.buyer_response_at,
        'approved_by_staff', c.manual_review_at is not null,
        'deleted_at', c.deleted_at
      ) as item
        from public.visit_safety_checks c
        join public.bookings b on b.id = c.booking_id
        left join public.missions m on m.id = b.mission_id
        left join public.requests r on r.id = m.request_id
        left join public.vendor_profiles vp on vp.id = c.vendor_profile_id
       where v_search is null
          or r.request_ref ilike '%' || v_search || '%'
          or c.booking_id::text ilike v_search || '%'
          or vp.display_name ilike '%' || v_search || '%'
       order by c.created_at desc
       offset greatest(coalesce(p_offset, 0), 0)
       limit 51
    ) x;
  return v_rows;
end;
$$;
revoke all on function public.admin_visit_photo_log(text, integer) from public, anon;
grant execute on function public.admin_visit_photo_log(text, integer) to authenticated, service_role;
