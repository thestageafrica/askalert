-- =============================================================================
-- Inspection visits: no automatic cancel or refund.
--  * A late vendor is no longer cancelled. After visit_silence_hours (admin setting, default 24) with
--    the visit not confirmed, the system opens a visit case, tells the admins and both people, and
--    stops the vendor payout. It never cancels and never refunds by itself.
--  * The vendor can add the buyer's code after a check-in without it.
--  * The check-in code box opens 2 hours before the visit (admin setting, was 30 minutes).
--  * Reminders to the vendor and the buyer, each in their own words, 24h/2h/1h before, at the time,
--    and 30 min / 2h / 12h after.
--  * The vendor's list no longer shows an old inspection row beside a booking that was cancelled or expired.
-- Down: supabase/rollbacks/20261211000019_visit_review_cases.down.sql
-- =============================================================================

alter table public.booking_policy_settings
  add column if not exists visit_silence_hours integer not null default 24
    check (visit_silence_hours between 1 and 168);
alter table public.booking_policy_settings alter column checkin_opens_minutes set default 120;
update public.booking_policy_settings set checkin_opens_minutes = 120
 where id = 'default' and checkin_opens_minutes = 30;

create table if not exists public.visit_cases (
  id            uuid primary key default gen_random_uuid(),
  booking_id    uuid not null references public.bookings (id) on delete cascade,
  reason        text not null
    check (reason in ('nobody_checked_in', 'vendor_absent', 'buyer_absent', 'code_missing')),
  status        text not null default 'open' check (status in ('open', 'closed')),
  evidence      jsonb not null default '{}'::jsonb,
  opened_at     timestamptz not null default timezone('utc', now()),
  closed_at     timestamptz,
  closed_reason text
);
create unique index if not exists visit_cases_one_open_idx on public.visit_cases (booking_id) where status = 'open';
create index if not exists visit_cases_status_idx on public.visit_cases (status, opened_at desc);
alter table public.visit_cases enable row level security;
drop policy if exists visit_cases_admin_read on public.visit_cases;
create policy visit_cases_admin_read on public.visit_cases for select to authenticated using (public.is_admin());
grant select on public.visit_cases to authenticated;
grant select, insert, update, delete on public.visit_cases to service_role;

-- Notification wording ---------------------------------------------------------------------------
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('visit_rem_vendor_m1440', null, 'Inspection in 24 hours', 'Your inspection is on {{when}}. Be ready and keep your phone on.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_vendor_m120',  null, 'Inspection in 2 hours', 'Your inspection is on {{when}}. The check-in code box is open now. Ask the buyer for their 4-digit code when you arrive.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_vendor_m60',   null, 'Inspection in 1 hour', 'Your inspection is on {{when}}. Message the buyer on chat to say you are on your way.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_vendor_p0',    null, 'It is inspection time', 'Open the booking, check in and enter the buyer''s code.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_vendor_p30',   null, 'You are late for the inspection', 'The buyer is waiting. Check in now, or message the buyer on chat so they know when you will arrive.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_vendor_p120',  null, 'The inspection is still not confirmed', 'Nothing is cancelled automatically, but AskAlert will review the visit if it stays unconfirmed. Check in or message the buyer.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_vendor_p720',  null, 'The inspection needs an answer', 'The visit is still not confirmed. Soon AskAlert will review it and contact you and the buyer.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_vendor_code',  null, 'Add the buyer''s code', 'You checked in without the buyer''s code. Ask the buyer for the 4-digit code and add it in the booking so both sides are confirmed.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_buyer_m1440',  null, 'Your inspection is in 24 hours', 'Your inspection is on {{when}}. Message the vendor on chat if anything changes.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_buyer_m120',   null, 'Your inspection is in 2 hours', 'Your inspection is on {{when}}. Check in with the vendor on chat to be sure the vendor is on schedule. Keep your arrival code ready.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_buyer_m60',    null, 'Your inspection is in 1 hour', 'Your inspection is in 1 hour''s time. Check in with the vendor on chat to be sure the vendor is on schedule.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_buyer_p0',     null, 'Your inspection is now', 'Tap I am ready in the booking, and give the vendor your arrival code when they arrive.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_buyer_p30',    null, 'The vendor has not checked in', 'Ask the vendor on chat where they are. Nothing is cancelled automatically.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_buyer_p120',   null, 'Still no check-in from the vendor', 'Please check on chat. If the visit stays unconfirmed, AskAlert will review it and contact you.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_buyer_p720',   null, 'Your inspection needs an answer', 'The visit is still not confirmed. Soon AskAlert will review it and contact you and the vendor.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_rem_buyer_ready',  null, 'The vendor is there', 'Your vendor has checked in. Tap I am ready in the booking, and give them your arrival code.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_under_review',     null, 'We are reviewing this visit', 'Nobody confirmed this visit in time. Nothing was cancelled or refunded. Our team will contact you to check what happened.', '/app/requests/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- Opening a case --------------------------------------------------------------------------------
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
revoke all on function public.booking_open_visit_case(uuid, text) from public, anon, authenticated;
grant execute on function public.booking_open_visit_case(uuid, text) to service_role;

-- A case closes by itself when the booking moves past the visit stage ------------------------------
create or replace function public.close_visit_cases()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r     record;
  v_n   integer := 0;
begin
  for r in
    select c.id, c.booking_id, b.current_stage
      from public.visit_cases c join public.bookings b on b.id = c.booking_id
     where c.status = 'open' and b.current_stage <> 'visit'
  loop
    update public.visit_cases set status = 'closed', closed_reason = 'moved_on', closed_at = timezone('utc', now())
     where id = r.id;
    if r.current_stage <> 'disputed'
       and not exists (select 1 from public.visit_cases c2 where c2.booking_id = r.booking_id and c2.status = 'open') then
      update public.payouts set frozen = false where booking_id = r.booking_id and frozen and status = 'pending';
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.close_visit_cases() from public, anon, authenticated;
grant execute on function public.close_visit_cases() to service_role;

-- Reminders -------------------------------------------------------------------------------------
create or replace function public.process_visit_reminders()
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
  v_when  text;
  v_epoch text;
  v_vkey  text;
  v_bkey  text;
  v_n     integer := 0;
begin
  for b in
    select bk.id, bk.buyer_user_id, bk.vendor_user_id, bk.visit_scheduled_at, bk.arrived_at,
           bk.arrival_proof, bk.buyer_ready_at
      from public.bookings bk
     where bk.current_stage = 'visit' and bk.visit_scheduled_at is not null
       and bk.visit_scheduled_at - interval '25 hours' <= v_now
       and bk.visit_scheduled_at + interval '14 hours' > v_now
       and not exists (select 1 from public.visit_cases c where c.booking_id = bk.id and c.status = 'open')
  loop
    -- Lagos time is UTC+1 all year.
    v_when  := to_char((b.visit_scheduled_at at time zone 'UTC') + interval '1 hour', 'FMDay, FMDD FMMon "at" HH24:MI');
    v_epoch := extract(epoch from b.visit_scheduled_at)::bigint::text;
    for o in
      select * from (values ('m1440', -1440), ('m120', -120), ('m60', -60),
                            ('p0', 0), ('p30', 30), ('p120', 120), ('p720', 720)) as t(tag, mins)
    loop
      v_t := b.visit_scheduled_at + make_interval(mins => o.mins);
      continue when v_now < v_t or v_now >= v_t + interval '60 minutes';

      if o.mins < 0 then
        v_vkey := 'visit_rem_vendor_' || o.tag;
        v_bkey := 'visit_rem_buyer_' || o.tag;
      else
        v_vkey := case when b.arrived_at is null then 'visit_rem_vendor_' || o.tag
                       when b.arrival_proof = 'vendor_only' and o.tag in ('p0', 'p30', 'p120') then 'visit_rem_vendor_code'
                       else null end;
        v_bkey := case when b.arrived_at is null then 'visit_rem_buyer_' || o.tag
                       when b.buyer_ready_at is null and o.tag in ('p0', 'p30', 'p120') then 'visit_rem_buyer_ready'
                       else null end;
      end if;

      begin
        if v_vkey is not null then
          perform public.notify(b.vendor_user_id::text, 'vendor', v_vkey,
            jsonb_build_object('booking_id', b.id, 'when', v_when), null,
            'visit_rem:' || b.id::text || ':' || v_epoch || ':' || v_vkey, b.id::text, null);
          v_n := v_n + 1;
        end if;
        if v_bkey is not null then
          perform public.notify(b.buyer_user_id::text, 'buyer', v_bkey,
            jsonb_build_object('booking_id', b.id, 'when', v_when), null,
            'visit_rem:' || b.id::text || ':' || v_epoch || ':' || v_bkey, b.id::text, null);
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
revoke all on function public.process_visit_reminders() from public, anon, authenticated;
grant execute on function public.process_visit_reminders() to service_role;

-- The timer runs the old work, then the reminders and the case clean-up ------------------------
alter function public.process_booking_timers() rename to process_booking_timers_pre19;
revoke all on function public.process_booking_timers_pre19() from public, anon, authenticated;
grant execute on function public.process_booking_timers_pre19() to service_role;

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
revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- The plan also says when the code box opens and whether the visit is under review -------------------
alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre19;
revoke all on function public.get_booking_plan_pre19(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre19(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan jsonb := public.get_booking_plan_pre19(p_booking_id);
  b      public.bookings;
  s      public.booking_policy_settings;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into s from public.booking_policy_settings where id = 'default';
  return v_plan || jsonb_build_object(
    'arrival_proof',        b.arrival_proof,
    'checkin_opens_minutes', s.checkin_opens_minutes,
    'visit_silence_hours',  s.visit_silence_hours,
    'visit_case_open',      exists (select 1 from public.visit_cases c where c.booking_id = p_booking_id and c.status = 'open'));
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- Admin settings: the two new figures (the pause length from the bank account work stays) -----------
create or replace function public.admin_update_booking_policy(p_patch jsonb, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_res  jsonb;
  v_old  public.booking_policy_settings;
  v_h    integer;
  v_sil  integer;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change booking rules' using errcode = '42501';
  end if;
  if p_patch is not null and jsonb_typeof(p_patch) = 'object' then
    if p_patch ? 'bank_change_pause_hours' then
      v_h := (p_patch->>'bank_change_pause_hours')::integer;
      if v_h is null or v_h < 0 or v_h > 720 then
        raise exception 'patch_invalid' using errcode = '22023';
      end if;
    end if;
    if p_patch ? 'visit_silence_hours' then
      v_sil := (p_patch->>'visit_silence_hours')::integer;
      if v_sil is null or v_sil < 1 or v_sil > 168 then
        raise exception 'patch_invalid' using errcode = '22023';
      end if;
    end if;
  end if;
  select * into v_old from public.booking_policy_settings where id = 'default';
  v_res := public.admin_update_booking_policy_base(p_patch, p_note);
  if v_h is not null then
    update public.booking_policy_settings set bank_change_pause_hours = v_h where id = 'default';
    v_res := v_res || jsonb_build_object('bank_change_pause_hours', v_h);
  end if;
  if v_sil is not null then
    update public.booking_policy_settings set visit_silence_hours = v_sil where id = 'default';
    v_res := v_res || jsonb_build_object('visit_silence_hours', v_sil);
  end if;
  if v_h is not null or v_sil is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (coalesce(v_uid::text, 'admin'), 'booking_policy_updated', 'booking_policy_settings', null,
            jsonb_build_object('old', jsonb_build_object('bank_change_pause_hours', v_old.bank_change_pause_hours,
                                                         'visit_silence_hours', v_old.visit_silence_hours),
                               'new', jsonb_build_object('bank_change_pause_hours', coalesce(v_h, v_old.bank_change_pause_hours),
                                                         'visit_silence_hours', coalesce(v_sil, v_old.visit_silence_hours)),
                               'note', coalesce(p_note, '')));
  end if;
  return v_res;
end;
$$;
revoke all on function public.admin_update_booking_policy(jsonb, text) from public, anon;
grant execute on function public.admin_update_booking_policy(jsonb, text) to authenticated;

-- The three functions below are the old ones with targeted changes (see the generator).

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
  v_upgrade boolean := false;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if b.current_stage <> 'visit' then raise exception 'wrong_stage' using errcode = '22023'; end if;
  if b.visit_scheduled_at is null then raise exception 'no_visit_time' using errcode = '22023'; end if;
  if b.noshow_outcome is not null then raise exception 'visit_closed' using errcode = '22023'; end if;
  -- A check-in without the code can be upgraded by adding the buyer's code later.
  v_upgrade := b.arrived_at is not null and b.arrival_proof = 'vendor_only'
               and nullif(btrim(coalesce(p_code, '')), '') is not null;
  if b.arrived_at is not null and not v_upgrade then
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
     set arrived_at = coalesce(arrived_at, v_now), arrival_proof = v_proof, state_version = state_version + 1
   where id = p_booking_id;
  perform public.booking_write_event(p_booking_id, case when v_upgrade then 'vendor_code_added' else 'vendor_arrived' end, 'vendor', null,
    jsonb_build_object('proof', v_proof, 'late', v_late),
    'arrive:' || p_booking_id::text || ':' || extract(epoch from b.visit_scheduled_at)::bigint::text);
  if not v_upgrade then perform public.booking_visit_notify(p_booking_id, 'vendor_arrived', 'buyer',
    'arrive:' || p_booking_id::text || ':' || extract(epoch from b.visit_scheduled_at)::bigint::text);
  end if;
  return jsonb_build_object('ok', true, 'proof', v_proof, 'late', v_late, 'upgraded', v_upgrade);
end;
$$;

create or replace function public.booking_resolve_noshow(p_booking_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  b        public.bookings;
  s        public.booking_policy_settings;
  v_now    timestamptz := timezone('utc', now());
  v_reason text;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.current_stage <> 'visit' or b.visit_scheduled_at is null or b.noshow_outcome is not null then
    return null;
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  if v_now < b.visit_scheduled_at + make_interval(hours => s.visit_silence_hours) then
    return null; -- still inside the waiting time: nothing happens
  end if;
  if b.arrived_at is not null and b.arrival_proof = 'code' then
    return null; -- both sides were there; the visit goes ahead
  end if;
  v_reason := case
    when b.arrived_at is null and b.buyer_ready_at is not null then 'vendor_absent'
    when b.arrived_at is null then 'nobody_checked_in'
    when b.buyer_ready_at is null then 'buyer_absent'
    else 'code_missing' end;
  if public.booking_open_visit_case(p_booking_id, v_reason) is null then
    return null;
  end if;
  return v_reason;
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
      and (bk.id is null or bk.current_stage not in ('cancelled', 'expired'))
  ) s;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;
