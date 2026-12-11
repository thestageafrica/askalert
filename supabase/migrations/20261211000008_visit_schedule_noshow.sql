-- =============================================================================
-- R2 (Prompt 133B): inspection visit date and time, reschedule, check-in, no-show and
-- cancellation rules. Every figure is an admin setting (booking_policy_settings).
-- Outcomes are decided on the server from timestamps, never from a button the other side can press.
-- Down: supabase/rollbacks/20261211000008_visit_schedule_noshow.down.sql
-- =============================================================================

-- 1. Settings ----------------------------------------------------------------
alter table public.booking_policy_settings
  add column if not exists checkin_grace_minutes     integer not null default 20  check (checkin_grace_minutes between 0 and 240),
  add column if not exists checkin_opens_minutes     integer not null default 30  check (checkin_opens_minutes between 0 and 1440),
  add column if not exists reschedule_limit          integer not null default 2   check (reschedule_limit between 0 and 10),
  add column if not exists reschedule_cutoff_hours   integer not null default 2   check (reschedule_cutoff_hours between 0 and 168),
  add column if not exists visit_max_days_ahead      integer not null default 14  check (visit_max_days_ahead between 1 and 90),
  add column if not exists vendor_strike_limit       integer not null default 3   check (vendor_strike_limit between 1 and 20),
  add column if not exists noshow_review_days        integer not null default 7   check (noshow_review_days between 1 and 60),
  add column if not exists arrival_code_tries        integer not null default 5   check (arrival_code_tries between 1 and 20),
  add column if not exists late_cancel_refund_pct    numeric(5,2) not null default 100 check (late_cancel_refund_pct between 0 and 100),
  add column if not exists require_arrival_before_visit_done boolean not null default false,
  add column if not exists require_visit_time_on_offer       boolean not null default false;

-- 2. Booking columns, change requests, strikes ---------------------------------
alter table public.bookings
  add column if not exists visit_change_count integer not null default 0,
  add column if not exists arrived_at         timestamptz,
  add column if not exists arrival_proof      text check (arrival_proof in ('code', 'vendor_only')),
  add column if not exists arrival_attempts   integer not null default 0,
  add column if not exists buyer_ready_at     timestamptz,
  add column if not exists noshow_outcome     text
    check (noshow_outcome in ('vendor_no_show', 'buyer_no_show', 'no_evidence', 'conflict')),
  add column if not exists noshow_decided_at  timestamptz,
  add column if not exists noshow_review_until timestamptz,
  add column if not exists noshow_review_note text;

create table if not exists public.booking_visit_changes (
  id               uuid primary key default gen_random_uuid(),
  booking_id       uuid not null references public.bookings (id) on delete cascade,
  proposed_by_role text not null check (proposed_by_role in ('buyer', 'vendor')),
  proposed_for     timestamptz not null,
  previous_at      timestamptz,
  reason           text not null default '',
  status           text not null default 'requested'
    check (status in ('requested', 'accepted', 'declined', 'withdrawn')),
  created_at       timestamptz not null default timezone('utc', now()),
  responded_at     timestamptz
);
create index if not exists booking_visit_changes_booking_idx on public.booking_visit_changes (booking_id, created_at desc);
create unique index if not exists booking_visit_changes_one_open_uidx
  on public.booking_visit_changes (booking_id) where status = 'requested';
alter table public.booking_visit_changes enable row level security;
drop policy if exists booking_visit_changes_service on public.booking_visit_changes;
create policy booking_visit_changes_service on public.booking_visit_changes for all to service_role using (true) with check (true);
grant select, insert, update on public.booking_visit_changes to service_role;

create table if not exists public.vendor_strikes (
  id                uuid primary key default gen_random_uuid(),
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  booking_id        uuid references public.bookings (id) on delete set null,
  reason_code       text not null,
  created_at        timestamptz not null default timezone('utc', now()),
  unique (booking_id, reason_code)
);
alter table public.vendor_strikes enable row level security;
drop policy if exists vendor_strikes_admin_read on public.vendor_strikes;
create policy vendor_strikes_admin_read on public.vendor_strikes for select to authenticated using (public.is_admin());
drop policy if exists vendor_strikes_service on public.vendor_strikes;
create policy vendor_strikes_service on public.vendor_strikes for all to service_role using (true) with check (true);
grant select on public.vendor_strikes to authenticated;
grant select, insert on public.vendor_strikes to service_role;

-- 3. Small internals --------------------------------------------------------------
create or replace function public.booking_set_visit_time_internal(p_booking_id uuid, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ib uuid;
begin
  update public.bookings
     set visit_scheduled_at = p_at,
         buyer_ready_at     = null,
         state_version      = state_version + 1,
         updated_at         = timezone('utc', now())
   where id = p_booking_id
  returning inspection_booking_id into v_ib;
  if v_ib is not null then
    update public.inspection_bookings set scheduled_at = p_at where id = v_ib;
  end if;
end;
$$;
revoke all on function public.booking_set_visit_time_internal(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.booking_set_visit_time_internal(uuid, timestamptz) to service_role;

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

create or replace function public.booking_visit_time_check(p_at timestamptz, p_min_lead_hours integer)
returns void
language plpgsql
stable
as $$
declare
  s public.booking_policy_settings;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  if p_at is null then
    raise exception 'visit_time_required' using errcode = '22023';
  end if;
  if p_at < timezone('utc', now()) + make_interval(hours => greatest(p_min_lead_hours, 0)) then
    raise exception 'visit_time_in_past' using errcode = '22023';
  end if;
  if p_at > timezone('utc', now()) + make_interval(days => s.visit_max_days_ahead) then
    raise exception 'visit_time_too_far' using errcode = '22023';
  end if;
end;
$$;

-- 4. The vendor sets the visit time -------------------------------------------------
create or replace function public.booking_set_visit_time(
  p_booking_id uuid,
  p_visit_at   timestamptz,
  p_note       text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  b     public.bookings;
  s     public.booking_policy_settings;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found' using errcode = 'P0002'; end if;
  if b.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if b.current_stage not in ('vendor_chosen', 'inspection_fee', 'visit') then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  -- After the buyer has paid, a change needs the buyer's agreement.
  if b.current_stage = 'visit' and b.visit_scheduled_at is not null then
    raise exception 'use_reschedule' using errcode = '22023';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  perform public.booking_visit_time_check(p_visit_at, s.reschedule_cutoff_hours);

  perform public.booking_set_visit_time_internal(p_booking_id, p_visit_at);
  perform public.booking_write_event(p_booking_id, 'visit_time_set', 'vendor', null,
    jsonb_build_object('visit_at', p_visit_at, 'note', left(coalesce(p_note, ''), 200)),
    'vts:' || p_booking_id::text || ':' || extract(epoch from p_visit_at)::bigint::text);
  perform public.booking_visit_notify(p_booking_id, 'visit_time_set', 'buyer',
    'vts:' || p_booking_id::text || ':' || extract(epoch from p_visit_at)::bigint::text);
  return jsonb_build_object('ok', true, 'visit_at', p_visit_at);
end;
$$;
revoke all on function public.booking_set_visit_time(uuid, timestamptz, text) from public, anon;
grant execute on function public.booking_set_visit_time(uuid, timestamptz, text) to authenticated;

-- 5. Reschedule: propose, answer, withdraw ----------------------------------------
create or replace function public.booking_propose_visit_change(
  p_booking_id uuid,
  p_visit_at   timestamptz,
  p_reason     text default ''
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
  v_role text;
  v_id   uuid;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found' using errcode = 'P0002'; end if;
  v_role := case when b.buyer_user_id = v_uid then 'buyer'
                 when b.vendor_user_id = v_uid then 'vendor' end;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if b.current_stage <> 'visit' or b.visit_scheduled_at is null then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if b.arrived_at is not null then
    raise exception 'visit_already_started' using errcode = '22023';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  if b.visit_change_count >= s.reschedule_limit then
    raise exception 'reschedule_limit_reached' using errcode = '22023';
  end if;
  if b.visit_scheduled_at - make_interval(hours => s.reschedule_cutoff_hours) < timezone('utc', now()) then
    raise exception 'reschedule_too_late' using errcode = '22023';
  end if;
  perform public.booking_visit_time_check(p_visit_at, 0);

  update public.booking_visit_changes
     set status = 'withdrawn', responded_at = timezone('utc', now())
   where booking_id = p_booking_id and status = 'requested';

  insert into public.booking_visit_changes (booking_id, proposed_by_role, proposed_for, previous_at, reason)
  values (p_booking_id, v_role, p_visit_at, b.visit_scheduled_at, left(coalesce(p_reason, ''), 300))
  returning id into v_id;

  update public.bookings set state_version = state_version + 1, updated_at = timezone('utc', now())
   where id = p_booking_id;
  perform public.booking_write_event(p_booking_id, 'visit_change_requested', v_role, null,
    jsonb_build_object('change_id', v_id, 'from', b.visit_scheduled_at, 'to', p_visit_at),
    'vcr:' || v_id::text);
  perform public.booking_visit_notify(p_booking_id, 'visit_change_requested',
    case when v_role = 'buyer' then 'vendor' else 'buyer' end, 'vcr:' || v_id::text);
  return jsonb_build_object('ok', true, 'change_id', v_id);
end;
$$;
revoke all on function public.booking_propose_visit_change(uuid, timestamptz, text) from public, anon;
grant execute on function public.booking_propose_visit_change(uuid, timestamptz, text) to authenticated;

create or replace function public.booking_respond_visit_change(
  p_change_id uuid,
  p_accept    boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  c      public.booking_visit_changes;
  b      public.bookings;
  v_role text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into c from public.booking_visit_changes where id = p_change_id for update;
  if not found then raise exception 'change_not_found' using errcode = 'P0002'; end if;
  select * into b from public.bookings where id = c.booking_id for update;
  v_role := case when b.buyer_user_id = v_uid then 'buyer'
                 when b.vendor_user_id = v_uid then 'vendor' end;
  if v_role is null or v_role = c.proposed_by_role then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if c.status <> 'requested' then
    raise exception 'change_already_answered' using errcode = '22023';
  end if;
  if b.current_stage <> 'visit' then raise exception 'wrong_stage' using errcode = '22023'; end if;

  if p_accept then
    if c.proposed_for < timezone('utc', now()) then
      raise exception 'visit_time_in_past' using errcode = '22023';
    end if;
    update public.booking_visit_changes set status = 'accepted', responded_at = timezone('utc', now()) where id = c.id;
    perform public.booking_set_visit_time_internal(c.booking_id, c.proposed_for);
    update public.bookings set visit_change_count = visit_change_count + 1 where id = c.booking_id;
    perform public.booking_write_event(c.booking_id, 'visit_rescheduled', v_role, null,
      jsonb_build_object('change_id', c.id, 'from', c.previous_at, 'to', c.proposed_for), 'vrs:' || c.id::text);
    perform public.booking_visit_notify(c.booking_id, 'visit_rescheduled', 'both', 'vrs:' || c.id::text);
  else
    update public.booking_visit_changes set status = 'declined', responded_at = timezone('utc', now()) where id = c.id;
    update public.bookings set state_version = state_version + 1 where id = c.booking_id;
    perform public.booking_write_event(c.booking_id, 'visit_change_declined', v_role, null,
      jsonb_build_object('change_id', c.id, 'kept', b.visit_scheduled_at), 'vcd:' || c.id::text);
    perform public.booking_visit_notify(c.booking_id, 'visit_change_declined',
      c.proposed_by_role, 'vcd:' || c.id::text);
  end if;
  return jsonb_build_object('ok', true, 'accepted', p_accept);
end;
$$;
revoke all on function public.booking_respond_visit_change(uuid, boolean) from public, anon;
grant execute on function public.booking_respond_visit_change(uuid, boolean) to authenticated;

create or replace function public.booking_withdraw_visit_change(p_change_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  c public.booking_visit_changes;
  b public.bookings;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into c from public.booking_visit_changes where id = p_change_id for update;
  if not found then raise exception 'change_not_found' using errcode = 'P0002'; end if;
  select * into b from public.bookings where id = c.booking_id;
  if c.status <> 'requested' then raise exception 'change_already_answered' using errcode = '22023'; end if;
  if not ((c.proposed_by_role = 'buyer' and b.buyer_user_id = v_uid)
       or (c.proposed_by_role = 'vendor' and b.vendor_user_id = v_uid)) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  update public.booking_visit_changes set status = 'withdrawn', responded_at = timezone('utc', now()) where id = c.id;
  update public.bookings set state_version = state_version + 1 where id = c.booking_id;
  perform public.booking_write_event(c.booking_id, 'visit_change_withdrawn', c.proposed_by_role, null,
    jsonb_build_object('change_id', c.id), 'vcw:' || c.id::text);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.booking_withdraw_visit_change(uuid) from public, anon;
grant execute on function public.booking_withdraw_visit_change(uuid) to authenticated;

-- 6. Check-in: buyer ready, vendor arrived ---------------------------------------------
create or replace function public.booking_buyer_ready(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  b public.bookings;
  s public.booking_policy_settings;
  v_now timestamptz := timezone('utc', now());
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if b.current_stage <> 'visit' or b.visit_scheduled_at is null then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  if v_now < b.visit_scheduled_at - make_interval(mins => s.checkin_opens_minutes) then
    raise exception 'checkin_not_open' using errcode = '22023';
  end if;
  if b.buyer_ready_at is not null then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  update public.bookings set buyer_ready_at = v_now, state_version = state_version + 1 where id = p_booking_id;
  perform public.booking_write_event(p_booking_id, 'buyer_ready', 'buyer', null,
    jsonb_build_object('late', v_now > b.visit_scheduled_at + make_interval(mins => s.checkin_grace_minutes)),
    'ready:' || p_booking_id::text || ':' || extract(epoch from b.visit_scheduled_at)::bigint::text);
  perform public.booking_visit_notify(p_booking_id, 'buyer_ready', 'vendor',
    'ready:' || p_booking_id::text || ':' || extract(epoch from b.visit_scheduled_at)::bigint::text);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.booking_buyer_ready(uuid) from public, anon;
grant execute on function public.booking_buyer_ready(uuid) to authenticated;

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
revoke all on function public.booking_vendor_arrive(uuid, text) from public, anon;
grant execute on function public.booking_vendor_arrive(uuid, text) to authenticated;

-- 7. Strikes ------------------------------------------------------------------------
create or replace function public.booking_add_vendor_strike(p_booking_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
  s public.booking_policy_settings;
  v_count integer;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then return; end if;
  insert into public.vendor_strikes (vendor_profile_id, booking_id, reason_code)
  values (b.vendor_profile_id, p_booking_id, p_reason)
  on conflict (booking_id, reason_code) do nothing;
  select * into s from public.booking_policy_settings where id = 'default';
  select count(*)::integer into v_count from public.vendor_strikes where vendor_profile_id = b.vendor_profile_id;
  if v_count >= s.vendor_strike_limit then
    perform public.notify_admins('system', 'A vendor reached the strike limit',
      'A vendor has reached the strike limit. Review the vendor.', 'vendor', b.vendor_profile_id::text,
      '/admin/vendors/', 'strike_limit:' || b.vendor_profile_id::text || ':' || v_count::text,
      'all', null, 'admin_operations');
  end if;
end;
$$;
revoke all on function public.booking_add_vendor_strike(uuid, text) from public, anon, authenticated;
grant execute on function public.booking_add_vendor_strike(uuid, text) to service_role;

-- 8. The fee payments of a booking, refunded by reason -----------------------------
create or replace function public.booking_refund_fee(
  p_booking_id uuid,
  p_reason     text,
  p_note       text,
  p_late_share boolean default false
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
  s public.booking_policy_settings;
  v_pay record;
  v_total integer := 0;
  v_amt   integer;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into s from public.booking_policy_settings where id = 'default';
  -- These refunds follow the booking rules, so they run as the system, not as an admin.
  perform set_config('askalert.system_refund', '1', true);
  for v_pay in
    select p.* from public.payments p
     where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
       and (p.booking_id = p_booking_id
            or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id))
  loop
    if p_late_share then
      -- A late cancellation: the fee less AskAlert's commission, at the share the admin set.
      v_amt := floor(greatest(v_pay.amount_minor - coalesce(v_pay.commission_minor, 0), 0)::numeric
                     * s.late_cancel_refund_pct / 100 + 0.5)::integer;
      if v_amt <= 0 then continue; end if;
      perform public.refund_booking_payment(v_pay.id, p_reason, p_note, v_amt);
      v_total := v_total + v_amt;
    else
      perform public.refund_booking_payment(v_pay.id, p_reason, p_note, null);
      v_total := v_total + v_pay.amount_minor;
    end if;
  end loop;
  perform set_config('askalert.system_refund', '0', true);
  return v_total;
end;
$$;
revoke all on function public.booking_refund_fee(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.booking_refund_fee(uuid, text, text, boolean) to service_role;

-- 9. Cancelling the visit -------------------------------------------------------------
create or replace function public.booking_cancel_visit(
  p_booking_id    uuid,
  p_state_version integer,
  p_reason        text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  b       public.bookings;
  s       public.booking_policy_settings;
  v_role  text;
  v_early boolean;
  v_paid  boolean;
  v_refund integer := 0;
  v_rule  text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found' using errcode = 'P0002'; end if;
  v_role := case when b.buyer_user_id = v_uid then 'buyer'
                 when b.vendor_user_id = v_uid then 'vendor' end;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if b.current_stage not in ('inspection_fee', 'visit') then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if b.state_version is distinct from p_state_version then
    raise exception 'stale_state' using errcode = '40001';
  end if;
  if b.arrived_at is not null then
    raise exception 'visit_already_started' using errcode = '22023';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  v_early := b.visit_scheduled_at is null
             or b.visit_scheduled_at - make_interval(hours => s.cancel_free_hours) >= timezone('utc', now());
  v_paid := exists (
    select 1 from public.payments p
     where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
       and (p.booking_id = p_booking_id
            or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id)));

  if v_paid then
    if v_role = 'vendor' then
      v_refund := public.booking_refund_fee(p_booking_id, 'vendor_cancelled', 'Vendor cancelled the visit');
      v_rule := 'vendor_cancelled';
      if not v_early then perform public.booking_add_vendor_strike(p_booking_id, 'late_vendor_cancel'); end if;
    elsif v_early then
      v_refund := public.booking_refund_fee(p_booking_id, 'buyer_cancel_early', 'Buyer cancelled in good time');
      v_rule := 'buyer_cancel_early';
    else
      v_refund := public.booking_refund_fee(p_booking_id, 'buyer_cancel_late', 'Buyer cancelled late', true);
      v_rule := 'buyer_cancel_late';
    end if;
  else
    update public.payments
       set status = 'cancelled', cancelled_at = timezone('utc', now()),
           failed_reason = 'booking_cancelled', updated_at = timezone('utc', now())
     where purpose = 'inspection_fee' and status in ('pending', 'pending_payment', 'draft')
       and (booking_id = p_booking_id
            or (b.inspection_booking_id is not null and inspection_booking_id = b.inspection_booking_id));
    v_rule := 'unpaid';
  end if;

  -- The refund may already have closed the booking; otherwise close it now.
  select * into b from public.bookings where id = p_booking_id;
  if b.current_stage not in ('cancelled', 'expired') then
    perform public.booking_advance_stage(
      p_booking_id, 'cancelled', v_role, b.state_version, 'booking_cancelled', null,
      jsonb_build_object('reason', left(coalesce(p_reason, ''), 300), 'by_role', v_role,
                         'rule', v_rule, 'refund_minor', v_refund),
      'cancel_visit:' || p_booking_id::text);
  end if;
  perform public.booking_visit_notify(p_booking_id, 'booking_cancelled',
    case when v_role = 'buyer' then 'vendor' else 'buyer' end, 'cancel_visit:' || p_booking_id::text);
  return jsonb_build_object('ok', true, 'rule', v_rule, 'refund_minor', v_refund);
end;
$$;
revoke all on function public.booking_cancel_visit(uuid, integer, text) from public, anon;
grant execute on function public.booking_cancel_visit(uuid, integer, text) to authenticated;

-- 10. The no-show decision, from timestamps only -------------------------------------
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
revoke all on function public.booking_resolve_noshow(uuid) from public, anon, authenticated;
grant execute on function public.booking_resolve_noshow(uuid) to service_role;

-- 11. Admin review of a no-show decision, within the review window -------------------
create or replace function public.admin_review_noshow(
  p_booking_id uuid,
  p_decision   text,   -- 'confirm' | 'refund_buyer'
  p_note       text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  b public.bookings;
  v_refund integer := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_note is null or char_length(btrim(p_note)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_decision not in ('confirm', 'refund_buyer') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.noshow_outcome is null then
    raise exception 'no_decision_to_review' using errcode = '22023';
  end if;
  if b.noshow_review_until is null or b.noshow_review_until < timezone('utc', now()) then
    raise exception 'review_window_closed' using errcode = '22023';
  end if;
  if p_decision = 'refund_buyer' then
    if b.noshow_outcome <> 'buyer_no_show' then
      raise exception 'already_refunded' using errcode = '22023';
    end if;
    v_refund := public.booking_refund_fee(p_booking_id, 'admin_goodwill', left(p_note, 200));
  end if;
  update public.bookings
     set noshow_review_until = null, noshow_review_note = left(p_note, 300)
   where id = p_booking_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_uid::text, 'noshow_reviewed', 'bookings', p_booking_id,
          jsonb_build_object('decision', p_decision, 'outcome', b.noshow_outcome, 'refund_minor', v_refund));
  perform public.booking_write_event(p_booking_id, 'noshow_reviewed', 'admin', null,
    jsonb_build_object('decision', p_decision), 'noshow_rev:' || p_booking_id::text);
  return jsonb_build_object('ok', true, 'refund_minor', v_refund);
end;
$$;
revoke all on function public.admin_review_noshow(uuid, text, text) from public, anon;
grant execute on function public.admin_review_noshow(uuid, text, text) to authenticated;

-- 12. Optional: a visit time can be required when an inspection offer is sent --------
create or replace function public.quotes_require_visit_time()
returns trigger
language plpgsql
as $$
declare
  s public.booking_policy_settings;
begin
  if new.kind = 'inspection_offer' then
    select * into s from public.booking_policy_settings where id = 'default';
    if s.require_visit_time_on_offer and nullif(new.breakdown->>'visitAt', '') is null then
      raise exception 'visit_time_required' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists quotes_require_visit_time_trg on public.quotes;
create trigger quotes_require_visit_time_trg
  before insert on public.quotes
  for each row execute function public.quotes_require_visit_time();

-- The offered time becomes the booking's visit time when the buyer chooses the quote.
create or replace function public.inspection_booking_take_offer_time()
returns trigger
language plpgsql
as $$
declare
  v_at text;
begin
  if new.scheduled_at is null and new.quote_id is not null then
    select q.breakdown->>'visitAt' into v_at from public.quotes q where q.id = new.quote_id;
    if v_at is not null and v_at <> '' then
      begin
        new.scheduled_at := v_at::timestamptz;
      exception when others then null;
      end;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists inspection_booking_take_offer_time_trg on public.inspection_bookings;
create trigger inspection_booking_take_offer_time_trg
  before insert on public.inspection_bookings
  for each row execute function public.inspection_booking_take_offer_time();

-- 13. Functions replaced with the new rules --------------------------------------------

create or replace function public.admin_update_booking_policy(
  p_patch jsonb,
  p_note  text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.booking_policy_settings;
  v_new public.booking_policy_settings;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change booking rules'
      using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch_invalid' using errcode = '22023';
  end if;

  select * into v_old from public.booking_policy_settings where id = 'default' for update;

  update public.booking_policy_settings
     set change_cap_pct         = coalesce((p_patch->>'change_cap_pct')::numeric,        change_cap_pct),
         cancel_free_hours      = coalesce((p_patch->>'cancel_free_hours')::integer,     cancel_free_hours),
         no_job_price_days      = coalesce((p_patch->>'no_job_price_days')::integer,     no_job_price_days),
         fee_auto_confirm_hours = coalesce((p_patch->>'fee_auto_confirm_hours')::integer, fee_auto_confirm_hours),
         job_auto_confirm_hours = coalesce((p_patch->>'job_auto_confirm_hours')::integer, job_auto_confirm_hours),
         payout_release_mode    = coalesce( p_patch->>'payout_release_mode',             payout_release_mode),
         checkin_grace_minutes   = coalesce((p_patch->>'checkin_grace_minutes')::integer,   checkin_grace_minutes),
         checkin_opens_minutes   = coalesce((p_patch->>'checkin_opens_minutes')::integer,   checkin_opens_minutes),
         reschedule_limit        = coalesce((p_patch->>'reschedule_limit')::integer,        reschedule_limit),
         reschedule_cutoff_hours = coalesce((p_patch->>'reschedule_cutoff_hours')::integer, reschedule_cutoff_hours),
         visit_max_days_ahead    = coalesce((p_patch->>'visit_max_days_ahead')::integer,    visit_max_days_ahead),
         vendor_strike_limit     = coalesce((p_patch->>'vendor_strike_limit')::integer,     vendor_strike_limit),
         noshow_review_days      = coalesce((p_patch->>'noshow_review_days')::integer,      noshow_review_days),
         arrival_code_tries      = coalesce((p_patch->>'arrival_code_tries')::integer,      arrival_code_tries),
         late_cancel_refund_pct  = coalesce((p_patch->>'late_cancel_refund_pct')::numeric,  late_cancel_refund_pct),
         require_arrival_before_visit_done = coalesce((p_patch->>'require_arrival_before_visit_done')::boolean, require_arrival_before_visit_done),
         require_visit_time_on_offer       = coalesce((p_patch->>'require_visit_time_on_offer')::boolean,       require_visit_time_on_offer),
         updated_by             = v_uid,
         updated_at             = timezone('utc', now())
   where id = 'default'
  returning * into v_new;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(v_uid::text, 'admin'),
    'booking_policy_updated',
    'booking_policy_settings',
    null,
    jsonb_build_object(
      'old', to_jsonb(v_old), 'new', to_jsonb(v_new),
      'note', coalesce(p_note, '')
    )
  );

  perform public.notify_admins(
    'system',
    'Booking rules updated',
    'Booking and refund rules were changed. Open settings to review the old and new values.',
    'booking_policy_settings', 'default',
    '/admin/settings/rates/',
    'booking_policy_changed:' || to_char(timezone('utc', now()), 'YYYYMMDDHH24MISSMS'),
    'all', null, 'admin_super'
  );

  return to_jsonb(v_new);
end;
$$;

create or replace function public.booking_refund_amount(
  p_pay         public.payments,
  p_reason_code text,
  p_requested   integer
)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_done integer;
  v_left integer;
  v_amt  integer;
begin
  select coalesce(sum(r.amount_minor), 0)::integer into v_done
    from public.refunds r
   where r.payment_id = p_pay.id and r.status in ('pending', 'processing', 'succeeded');
  v_left := p_pay.amount_minor - v_done;
  if v_left <= 0 then
    raise exception 'already_refunded' using errcode = '22023';
  end if;

  v_amt := case p_reason_code
    when 'vendor_no_show'     then v_left
    when 'visit_unresolved'   then v_left
    when 'vendor_cancelled'   then v_left
    when 'no_job_price'       then v_left
    when 'wrong_person'       then v_left
    -- The buyer cancelled early: everything but the processing fee.
    when 'buyer_cancel_early' then v_left
    -- Late cancel: the vendor keeps their share; only an admin can choose a goodwill amount.
    when 'buyer_cancel_late'  then 0
    else coalesce(p_requested, v_left)
  end;
  if p_requested is not null and p_reason_code in ('admin_goodwill', 'dispute_resolution', 'buyer_cancel_late') then
    v_amt := p_requested;
  end if;
  if v_amt <= 0 then
    raise exception 'not_refundable' using errcode = '22023';
  end if;
  if v_amt > v_left then
    raise exception 'refund_exceeds_payment' using errcode = '22023';
  end if;
  return v_amt;
end;
$$;

create or replace function public.refund_booking_payment(
  p_payment_id   uuid,
  p_reason_code  text,
  p_note         text    default '',
  p_amount_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_is_admin boolean := false;
  v_pay     public.payments;
  v_b       public.bookings;
  v_amount  integer;
  v_refund  uuid;
  v_kind    text;
  v_done    jsonb;
begin
  if p_reason_code not in (
    'vendor_no_show', 'vendor_cancelled', 'no_job_price', 'wrong_person',
    'buyer_cancel_early', 'buyer_cancel_late', 'admin_goodwill', 'dispute_resolution',
    'visit_unresolved'
  ) then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  -- Signed-in callers must be admins; the system (service role, no user) runs the timers.
  if v_uid is not null and coalesce(current_setting('askalert.system_refund', true), '') <> '1' then
    v_is_admin := public.has_admin_role(array['admin_super', 'admin_operations']);
    if not v_is_admin then
      raise exception 'permission_denied' using errcode = '42501';
    end if;
    if p_note is null or char_length(btrim(p_note)) < 5 then
      raise exception 'reason_required' using errcode = '22023';
    end if;
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  if v_pay.status not in ('paid', 'partially_refunded') then
    raise exception 'payment_not_refundable' using errcode = '22023';
  end if;
  if v_pay.purpose not in ('inspection_fee', 'inspection_balance', 'service_payment',
                           'change_order', 'booking', 'job_balance') then
    raise exception 'payment_not_refundable' using errcode = '22023';
  end if;

  -- An early cancellation is only early if the visit is still far enough away.
  if p_reason_code = 'buyer_cancel_early' and not v_is_admin then
    select * into v_b from public.bookings
     where id = coalesce(v_pay.booking_id,
                         (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));
    if v_b.visit_scheduled_at is null
       or v_b.visit_scheduled_at - make_interval(hours => (public.get_booking_policy_settings()).cancel_free_hours)
          < timezone('utc', now()) then
      raise exception 'not_early_enough' using errcode = '22023';
    end if;
  end if;

  v_amount := public.booking_refund_amount(v_pay, p_reason_code, p_amount_minor);
  v_kind := case when v_amount >= v_pay.amount_minor then 'full' else 'partial' end;

  insert into public.refunds (payment_id, amount_minor, kind, status, reason, reason_code, created_by)
  values (p_payment_id, v_amount, v_kind, 'processing',
          left(coalesce(nullif(btrim(p_note), ''), p_reason_code), 500), p_reason_code, v_uid)
  returning id into v_refund;

  if v_uid is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (v_uid::text, 'booking_refund_requested', 'refunds', v_refund,
            jsonb_build_object('payment_id', p_payment_id, 'amount_minor', v_amount,
                               'reason_code', p_reason_code));
  end if;

  -- The sandbox has no provider to wait for.
  if v_pay.provider = 'sandbox' then
    v_done := public.service_complete_refund(v_refund, 'sandbox_refund_' || v_refund::text);
    return jsonb_build_object('ok', true, 'refund_id', v_refund, 'amount_minor', v_amount,
                              'status', 'succeeded', 'completed', v_done);
  end if;

  return jsonb_build_object('ok', true, 'refund_id', v_refund, 'amount_minor', v_amount,
                            'status', 'processing', 'provider_ref', v_pay.provider_ref);
end;
$$;

create or replace function public.booking_vendor_mark_visit_done(
  p_booking_id    uuid,
  p_state_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_booking public.bookings;
  v_gate    boolean;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  -- Must be the vendor
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_booking.vendor_profile_id and vp.user_id = v_uid
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'visit' then
    raise exception 'wrong_stage'
      using errcode = '22023',
            detail  = 'booking must be in visit stage';
  end if;

  select require_arrival_before_visit_done into v_gate from public.booking_policy_settings where id = 'default';
  if coalesce(v_gate, false) and v_booking.arrived_at is null then
    raise exception 'arrival_required' using errcode = '22023';
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'job_price', 'vendor', p_state_version,
    'visit_done',
    null,
    '{}',
    'visit_done:' || p_booking_id::text
  );
end;
$$;

create or replace function public.process_booking_timers()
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

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_booking     public.bookings;
  v_caller_role text;
  v_plan_keys   text[];
  v_stage_key   text;
  v_stage_obj   jsonb;
  v_stages      jsonb := '[]';
  v_chg         public.booking_visit_changes;
  v_pol         public.booking_policy_settings;
  v_can_resched boolean := false;
  v_window_open boolean := false;
  v_current_idx integer;
  v_next_action jsonb;
  v_timeline    jsonb;
  v_changes     jsonb;
  v_change      public.booking_extra_work;
  v_policy      text;
  v_can_skip    boolean;
  v_skip_balance integer;
  v_pay_purpose text;
  i             integer;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  if public.is_admin() then
    v_caller_role := 'admin';
  elsif v_uid = v_booking.buyer_user_id then
    v_caller_role := 'buyer';
  elsif exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_booking.vendor_profile_id and vp.user_id = v_uid
  ) then
    v_caller_role := 'vendor';
  else
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select array(select jsonb_array_elements_text(v_booking.stage_plan))
  into v_plan_keys;

  if v_plan_keys is null or array_length(v_plan_keys, 1) = 0 then
    raise exception 'missing_stage_plan' using errcode = '22023';
  end if;

  v_current_idx := array_position(v_plan_keys, v_booking.current_stage);
  if v_current_idx is null then
    select max(k.ord)::integer
      into v_current_idx
      from unnest(v_plan_keys) with ordinality as k(key, ord)
     where v_booking.stage_timestamps ? k.key;
    v_current_idx := coalesce(v_current_idx, 1);
  end if;

  for i in 1 .. array_length(v_plan_keys, 1) loop
    v_stage_key := v_plan_keys[i];
    v_stage_obj := jsonb_build_object(
      'key',    v_stage_key,
      'status', case
        when i < v_current_idx                     then 'done'
        when i = v_current_idx                     then 'current'
        when v_booking.inspection_skipped
             and v_stage_key in (
               'inspection_fee','visit','job_price','pay_balance'
             )                                     then 'skipped'
        else 'upcoming'
      end,
      'at', v_booking.stage_timestamps->>v_stage_key
    );
    v_stages := v_stages || jsonb_build_array(v_stage_obj);
  end loop;

  v_policy   := public.booking_effective_policy(v_booking);
  v_can_skip := v_booking.quote_type = 'inspection_first'
                and not v_booking.inspection_skipped
                and (v_policy <> 'required' or v_booking.skip_override_reason is not null);

  -- Open change request, if any (newest first for the card).
  select * into v_change
    from public.booking_extra_work c
   where c.booking_id = p_booking_id and c.status in ('pending_admin', 'requested', 'approved')
   order by c.created_at desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'status', c.status, 'amount_minor', c.amount_minor,
           'reason', c.reason, 'over_cap', c.over_cap, 'created_at', c.created_at
         ) order by c.created_at), '[]'::jsonb)
    into v_changes
    from public.booking_extra_work c where c.booking_id = p_booking_id;

  v_skip_balance := case when v_booking.skip_price_minor is not null
    then greatest(v_booking.skip_price_minor
                  - least(public.booking_fee_paid_minor(p_booking_id), v_booking.skip_price_minor), 0)
  end;

  v_pay_purpose := case when v_booking.credited_fee_minor > 0 then 'inspection_balance' else 'service_payment' end;

  select * into v_pol from public.booking_policy_settings where id = 'default';
  select * into v_chg from public.booking_visit_changes
   where booking_id = p_booking_id and status = 'requested' order by created_at desc limit 1;
  v_can_resched := v_booking.visit_scheduled_at is not null
    and v_booking.arrived_at is null
    and v_booking.visit_change_count < v_pol.reschedule_limit
    and v_booking.visit_scheduled_at - make_interval(hours => v_pol.reschedule_cutoff_hours) > timezone('utc', now());
  v_window_open := v_booking.visit_scheduled_at is not null
    and timezone('utc', now()) >= v_booking.visit_scheduled_at - make_interval(mins => v_pol.checkin_opens_minutes);

  v_next_action := case v_booking.current_stage

    when 'inspection_fee' then case
      -- Skip agreement in progress
      when v_booking.skip_status = 'requested' and v_booking.skip_requested_by = 'buyer' then
        case v_caller_role
          when 'vendor' then jsonb_build_object('key', 'respond_skip_request',
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'send_fixed_price'),
              jsonb_build_object('key', 'keep_inspection')))
          when 'buyer' then jsonb_build_object('key', 'waiting_for_skip_response',
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'pay_inspection_fee', 'purpose', 'inspection_fee',
                                 'amount_minor', v_booking.inspection_fee_minor)))
          else null end
      when v_booking.skip_status = 'requested' and v_booking.skip_requested_by = 'vendor' then
        case v_caller_role
          when 'buyer' then jsonb_build_object('key', 'respond_skip_request',
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'agree_skip_inspection'),
              jsonb_build_object('key', 'keep_inspection')))
          when 'vendor' then jsonb_build_object('key', 'waiting_for_skip_response')
          else null end
      when v_booking.skip_status = 'agreed' then
        case v_caller_role
          when 'vendor' then jsonb_build_object('key', 'send_fixed_price')
          when 'buyer'  then jsonb_build_object('key', 'waiting_for_fixed_price')
          else null end
      when v_booking.skip_status = 'price_sent' then
        case v_caller_role
          when 'buyer' then jsonb_build_object('key', 'respond_fixed_price',
            'amount_minor', v_skip_balance,
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'accept_fixed_price', 'amount_minor', v_skip_balance),
              jsonb_build_object('key', 'keep_inspection')))
          when 'vendor' then jsonb_build_object('key', 'waiting_for_fixed_price_response')
          else null end
      else case v_caller_role
        when 'buyer' then jsonb_build_object(
          'key', 'pay_inspection_fee', 'purpose', 'inspection_fee',
          'amount_minor', v_booking.inspection_fee_minor,
          'secondary', case when v_can_skip
            then jsonb_build_array(jsonb_build_object('key', 'skip_inspection'))
            else '[]'::jsonb end)
        when 'vendor' then jsonb_build_object('key', 'waiting_for_inspection_fee',
          'secondary', case when v_can_skip
            then jsonb_build_array(jsonb_build_object('key', 'no_inspection_needed'))
            else '[]'::jsonb end)
        else null end
    end

    when 'visit' then case
      when v_booking.skip_status = 'requested' and v_booking.skip_requested_by = 'buyer' then
        case v_caller_role
          when 'vendor' then jsonb_build_object('key', 'respond_skip_request',
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'send_fixed_price'),
              jsonb_build_object('key', 'keep_inspection')))
          when 'buyer' then jsonb_build_object('key', 'waiting_for_skip_response')
          else null end
      when v_booking.skip_status = 'requested' and v_booking.skip_requested_by = 'vendor' then
        case v_caller_role
          when 'buyer' then jsonb_build_object('key', 'respond_skip_request',
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'agree_skip_inspection'),
              jsonb_build_object('key', 'keep_inspection')))
          when 'vendor' then jsonb_build_object('key', 'waiting_for_skip_response')
          else null end
      when v_booking.skip_status = 'agreed' then
        case v_caller_role
          when 'vendor' then jsonb_build_object('key', 'send_fixed_price')
          when 'buyer'  then jsonb_build_object('key', 'waiting_for_fixed_price')
          else null end
      when v_booking.skip_status = 'price_sent' then
        case v_caller_role
          when 'buyer' then jsonb_build_object('key', 'respond_fixed_price',
            'amount_minor', v_skip_balance,
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'accept_fixed_price', 'amount_minor', v_skip_balance),
              jsonb_build_object('key', 'keep_inspection')))
          when 'vendor' then jsonb_build_object('key', 'waiting_for_fixed_price_response')
          else null end
      else case v_caller_role
        when 'buyer' then case
          when v_chg.id is not null and v_chg.proposed_by_role = 'vendor' then jsonb_build_object(
            'key', 'respond_visit_change', 'change_id', v_chg.id, 'visit_at', v_chg.proposed_for,
            'secondary', jsonb_build_array(jsonb_build_object('key', 'accept_visit_change', 'change_id', v_chg.id),
                                           jsonb_build_object('key', 'decline_visit_change', 'change_id', v_chg.id)))
          when v_chg.id is not null then jsonb_build_object(
            'key', 'waiting_for_visit_change', 'change_id', v_chg.id, 'visit_at', v_chg.proposed_for,
            'secondary', jsonb_build_array(jsonb_build_object('key', 'withdraw_visit_change', 'change_id', v_chg.id)))
          when v_window_open and v_booking.buyer_ready_at is null and v_booking.visit_scheduled_at is not null then jsonb_build_object(
            'key', 'buyer_ready', 'visit_at', v_booking.visit_scheduled_at,
            'secondary', jsonb_build_array(jsonb_build_object('key', 'cancel_visit')))
          else jsonb_build_object(
            'key', 'waiting_for_visit', 'visit_at', v_booking.visit_scheduled_at,
            'secondary', (case when v_can_resched then jsonb_build_array(jsonb_build_object('key', 'propose_reschedule')) else '[]'::jsonb end)
                      || (case when v_can_skip then jsonb_build_array(jsonb_build_object('key', 'skip_inspection')) else '[]'::jsonb end)
                      || jsonb_build_array(jsonb_build_object('key', 'cancel_visit')))
        end
        when 'vendor' then case
          when v_chg.id is not null and v_chg.proposed_by_role = 'buyer' then jsonb_build_object(
            'key', 'respond_visit_change', 'change_id', v_chg.id, 'visit_at', v_chg.proposed_for,
            'secondary', jsonb_build_array(jsonb_build_object('key', 'accept_visit_change', 'change_id', v_chg.id),
                                           jsonb_build_object('key', 'decline_visit_change', 'change_id', v_chg.id)))
          when v_chg.id is not null then jsonb_build_object(
            'key', 'waiting_for_visit_change', 'change_id', v_chg.id, 'visit_at', v_chg.proposed_for,
            'secondary', jsonb_build_array(jsonb_build_object('key', 'withdraw_visit_change', 'change_id', v_chg.id)))
          when v_booking.visit_scheduled_at is null then jsonb_build_object(
            'key', 'set_visit_time',
            'secondary', (case when v_can_skip then jsonb_build_array(jsonb_build_object('key', 'no_inspection_needed')) else '[]'::jsonb end)
                      || jsonb_build_array(jsonb_build_object('key', 'cancel_visit')))
          when v_booking.arrived_at is null then jsonb_build_object(
            'key', 'vendor_arrive', 'visit_at', v_booking.visit_scheduled_at,
            'disabled', not v_window_open, 'disabled_reason', case when not v_window_open then 'visit_not_open' end,
            'secondary', (case when v_can_resched then jsonb_build_array(jsonb_build_object('key', 'propose_reschedule')) else '[]'::jsonb end)
                      || (case when v_pol.require_arrival_before_visit_done then '[]'::jsonb
                               else jsonb_build_array(jsonb_build_object('key', 'mark_visit_done')) end)
                      || (case when v_can_skip then jsonb_build_array(jsonb_build_object('key', 'no_inspection_needed')) else '[]'::jsonb end)
                      || jsonb_build_array(jsonb_build_object('key', 'cancel_visit')))
          else jsonb_build_object(
            'key', 'vendor_confirm_visit',
            'secondary', jsonb_build_array(jsonb_build_object('key', 'mark_visit_done')))
        end
        else null end
    end

    when 'job_price' then case
      when v_booking.job_price_minor is not null and v_booking.job_counter_status = 'proposed' then
        case v_caller_role
          when 'vendor' then jsonb_build_object('key', 'respond_to_job_counter',
            'amount_minor', v_booking.job_counter_minor,
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'accept_job_counter', 'amount_minor', v_booking.job_counter_minor),
              jsonb_build_object('key', 'keep_job_price', 'amount_minor', v_booking.job_price_minor)))
          when 'buyer' then jsonb_build_object('key', 'waiting_for_counter_response')
          else null end
      when v_booking.job_price_minor is not null then
        case v_caller_role
          when 'buyer' then jsonb_build_object(
            'key', 'respond_to_job_price', 'amount_minor', v_booking.balance_minor,
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'accept_job_price', 'amount_minor', v_booking.balance_minor),
              case when v_booking.job_counter_round >= 1
                then jsonb_build_object('key', 'negotiate_job_price', 'disabled', true,
                                        'disabled_reason', 'counter_round_used')
                else jsonb_build_object('key', 'negotiate_job_price') end,
              jsonb_build_object('key', 'decline_job_price')))
          when 'vendor' then jsonb_build_object('key', 'waiting_for_buyer_job_price_response')
          else null end
      else case v_caller_role
        when 'vendor' then jsonb_build_object('key', 'send_job_price',
          'secondary', jsonb_build_array(jsonb_build_object('key', 'send_job_price_form')))
        when 'buyer' then jsonb_build_object('key', 'waiting_for_job_price')
        else null end
    end

    when 'pay_balance' then case v_caller_role
      when 'buyer' then jsonb_build_object('key', 'pay_balance', 'purpose', 'inspection_balance',
        'amount_minor', v_booking.balance_minor)
      when 'vendor' then jsonb_build_object('key', 'waiting_for_balance_payment')
      else null end

    when 'pay' then case v_caller_role
      when 'buyer' then jsonb_build_object('key', 'pay_service', 'purpose', v_pay_purpose,
        'amount_minor', case when v_booking.credited_fee_minor > 0
                             then v_booking.balance_minor
                             else coalesce(v_booking.job_price_minor, v_booking.total_minor) end)
      when 'vendor' then jsonb_build_object('key', 'waiting_for_payment')
      else null end

    when 'service' then case
      -- Extra work comes first: it needs an answer or a payment before anything else.
      when v_change.id is not null and v_change.status = 'requested' and v_caller_role = 'buyer' then
        jsonb_build_object('key', 'respond_change_request', 'amount_minor', v_change.amount_minor,
          'change_id', v_change.id,
          'secondary', jsonb_build_array(
            jsonb_build_object('key', 'approve_change', 'amount_minor', v_change.amount_minor),
            jsonb_build_object('key', 'decline_change')))
      when v_change.id is not null and v_change.status = 'approved' and v_caller_role = 'buyer' then
        jsonb_build_object('key', 'pay_change_order', 'purpose', 'change_order',
          'amount_minor', v_change.amount_minor, 'change_id', v_change.id)
      when v_change.id is not null and v_caller_role = 'vendor' then
        jsonb_build_object('key', 'extra_work_pending', 'change_id', v_change.id,
          'change_status', v_change.status,
          'secondary', jsonb_build_array(
            jsonb_build_object('key', 'cancel_change_request'),
            jsonb_build_object('key', 'mark_job_done', 'disabled', true,
                               'disabled_reason', 'extra_work_unresolved')))
      when v_booking.vendor_marked_done_at is not null then
        case v_caller_role
          when 'buyer' then jsonb_build_object('key', 'confirm_or_dispute',
            'secondary', jsonb_build_array(
              jsonb_build_object('key', 'confirm_job_done'),
              jsonb_build_object('key', 'report_issue')))
          when 'vendor' then jsonb_build_object('key', 'waiting_for_buyer_confirmation')
          else null end
      else case v_caller_role
        when 'vendor' then jsonb_build_object('key', 'vendor_in_service',
          'secondary', jsonb_build_array(
            jsonb_build_object('key', 'start_job'),
            jsonb_build_object('key', 'mark_job_done'),
            jsonb_build_object('key', 'raise_extra_work')))
        when 'buyer' then jsonb_build_object('key', 'waiting_for_service')
        else null end
    end

    when 'done' then case v_caller_role
      when 'buyer'  then jsonb_build_object('key', 'rate_vendor')
      when 'vendor' then jsonb_build_object('key', 'payout_status')
      else null end

    when 'cancelled' then jsonb_build_object('key', 'booking_cancelled')
    when 'expired'   then jsonb_build_object('key', 'booking_expired')
    when 'disputed'  then jsonb_build_object('key', 'booking_disputed')

    else null
  end;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id',           be.id,
      'event_key',    be.event_key,
      'actor_role',   be.actor_role,
      'amount_minor', be.amount_minor,
      'meta',         be.meta,
      'at',           be.created_at
    ) order by be.created_at asc
  ), '[]'::jsonb)
  into v_timeline
  from public.booking_events be
  where be.booking_id = p_booking_id;

  return jsonb_build_object(
    'booking_id',            p_booking_id,
    'quote_type',            v_booking.quote_type,
    'inspection_policy',     v_policy,
    'current_stage',         v_booking.current_stage,
    'terminal',              case when v_booking.current_stage in ('cancelled','expired','disputed')
                                  then v_booking.current_stage end,
    'state_version',         v_booking.state_version,
    'inspection_skipped',    v_booking.inspection_skipped,
    'skip_status',           v_booking.skip_status,
    'inspection_fee_minor',  v_booking.inspection_fee_minor,
    'credited_fee_minor',    v_booking.credited_fee_minor,
    'job_price_minor',       v_booking.job_price_minor,
    'job_counter_minor',     v_booking.job_counter_minor,
    'balance_minor',         v_booking.balance_minor,
    'extra_total_minor',     v_booking.extra_total_minor,
    'visit_scheduled_at',    v_booking.visit_scheduled_at,
    'visit_change_count',    v_booking.visit_change_count,
    'visit_changes_left',    greatest(v_pol.reschedule_limit - v_booking.visit_change_count, 0),
    'visit_change',          case when v_chg.id is not null then jsonb_build_object(
                               'id', v_chg.id, 'proposed_by_role', v_chg.proposed_by_role,
                               'proposed_for', v_chg.proposed_for, 'previous_at', v_chg.previous_at,
                               'reason', v_chg.reason) end,
    'arrived_at',            v_booking.arrived_at,
    'buyer_ready_at',        v_booking.buyer_ready_at,
    'noshow_outcome',        v_booking.noshow_outcome,
    'checkin_grace_minutes', v_pol.checkin_grace_minutes,
    -- The arrival code is for the buyer only. The vendor has to hear it from the buyer.
    'arrival_code',          case when v_caller_role = 'buyer' and v_booking.current_stage = 'visit' then (
                               select ib.check_in_code from public.inspection_bookings ib
                                where ib.id = v_booking.inspection_booking_id) end,
    'vendor_marked_done_at', v_booking.vendor_marked_done_at,
    'caller_role',           v_caller_role,
    'stages',                v_stages,
    'next_action',           v_next_action,
    'change_requests',       v_changes,
    'timeline',              v_timeline
  );
end;
$$;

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
  v_b       public.bookings;
  v_plan    jsonb;
  v_amount  integer := nullif(p_input->>'amount_minor', '')::integer;
  v_text    text    := coalesce(p_input->>'text', '');
  v_mats    boolean := coalesce((p_input->>'includes_materials')::boolean, false);
  v_trans   boolean := coalesce((p_input->>'includes_transport')::boolean, false);
  v_change  uuid;
  v_pay     jsonb;
  v_result  jsonb;
  v_purpose text;
  v_next    jsonb;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if not found then
    return jsonb_build_object('status', 'error', 'code', 'booking_not_found');
  end if;
  if p_user_id is distinct from v_b.buyer_user_id and p_user_id is distinct from v_b.vendor_user_id then
    return jsonb_build_object('status', 'error', 'code', 'not_authorised');
  end if;

  if exists (select 1 from public.booking_wa_taps where token_hash = p_token_hash) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if v_b.state_version <> p_state_version then
    return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
  end if;

  -- Actions that need something typed first.
  if p_action in ('send_job_price', 'send_job_price_form', 'send_fixed_price', 'negotiate_job_price', 'raise_extra_work')
     and coalesce(v_amount, 0) <= 0 then
    return jsonb_build_object('status', 'needs_input', 'prompt',
      case p_action when 'negotiate_job_price' then 'counter_amount'
                    when 'raise_extra_work' then 'extra_work' else 'price' end);
  end if;
  if p_action = 'report_issue' and char_length(btrim(v_text)) < 5 then
    return jsonb_build_object('status', 'needs_input', 'prompt', 'issue');
  end if;

  perform public.booking_wa_as(p_user_id);
  v_plan := public.get_booking_plan(p_booking_id);

  begin
    case p_action
      when 'pay_inspection_fee' then
        v_pay := public.create_booking_payment(p_booking_id, 'inspection_fee', null);
      when 'pay_balance' then
        v_pay := public.create_booking_payment(p_booking_id, 'inspection_balance', null);
      when 'pay_service' then
        v_pay := public.create_booking_payment(p_booking_id,
          case when coalesce(v_b.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end, null);
      when 'pay_change_order' then
        v_pay := public.create_booking_payment(p_booking_id, 'change_order', null);
      when 'accept_job_price' then
        perform public.booking_buyer_accept_job_price(p_booking_id, p_state_version);
        v_next := (public.get_booking_plan(p_booking_id))->'next_action';
        v_purpose := v_next->>'purpose';
        if v_purpose is not null then
          v_pay := public.create_booking_payment(p_booking_id, v_purpose, null);
        end if;
      when 'accept_fixed_price' then
        perform public.buyer_accept_fixed_price(p_booking_id);
        v_next := (public.get_booking_plan(p_booking_id))->'next_action';
        v_purpose := v_next->>'purpose';
        if v_purpose is not null then
          v_pay := public.create_booking_payment(p_booking_id, v_purpose, null);
        end if;
      when 'decline_job_price' then
        perform public.booking_buyer_decline_job_price(p_booking_id, p_state_version, '');
      when 'negotiate_job_price' then
        perform public.booking_buyer_counter_job_price(p_booking_id, p_state_version, v_amount);
      when 'accept_job_counter' then
        perform public.booking_vendor_respond_job_counter(p_booking_id, p_state_version, true);
      when 'keep_job_price' then
        perform public.booking_vendor_respond_job_counter(p_booking_id, p_state_version, false);
      when 'skip_inspection' then
        perform public.request_skip_inspection(p_booking_id, 'buyer');
      when 'no_inspection_needed' then
        perform public.request_skip_inspection(p_booking_id, 'vendor');
      when 'agree_skip_inspection' then
        perform public.respond_skip_inspection(p_booking_id, true);
      when 'keep_inspection' then
        if v_b.skip_status = 'price_sent' and p_user_id = v_b.buyer_user_id then
          perform public.buyer_decline_fixed_price(p_booking_id);
        else
          perform public.respond_skip_inspection(p_booking_id, false);
        end if;
      when 'send_fixed_price' then
        perform public.vendor_send_fixed_price(p_booking_id, v_amount,
          jsonb_build_object('includesMaterials', v_mats, 'includesTransport', v_trans, 'conditions', v_text));
      when 'mark_visit_done' then
        perform public.booking_vendor_mark_visit_done(p_booking_id, p_state_version);
      when 'send_job_price', 'send_job_price_form' then
        perform public.booking_vendor_send_job_price(p_booking_id, p_state_version, v_amount, v_mats, v_trans, v_text);
      when 'start_job' then
        perform public.vendor_start_booking(p_booking_id);
      when 'mark_job_done' then
        perform public.booking_vendor_mark_job_done(p_booking_id, p_state_version);
      when 'raise_extra_work' then
        perform public.vendor_request_change(p_booking_id, v_amount, v_text, null);
      when 'approve_change', 'decline_change' then
        select (c->>'id')::uuid into v_change
          from jsonb_array_elements(coalesce(v_plan->'change_requests', '[]'::jsonb)) c
         where c->>'status' = 'requested' limit 1;
        if v_change is null then
          return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
        end if;
        perform public.buyer_respond_change_request(v_change, p_action = 'approve_change');
      when 'cancel_change_request' then
        select (c->>'id')::uuid into v_change
          from jsonb_array_elements(coalesce(v_plan->'change_requests', '[]'::jsonb)) c
         where c->>'status' in ('pending_admin', 'requested') limit 1;
        if v_change is null then
          return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
        end if;
        perform public.vendor_cancel_change_request(v_change);
      when 'accept_visit_change', 'decline_visit_change' then
        select id into v_change from public.booking_visit_changes where booking_id = p_booking_id and status = 'requested' limit 1;
        if v_change is null then
          return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
        end if;
        perform public.booking_respond_visit_change(v_change, p_action = 'accept_visit_change');
      when 'buyer_ready' then
        perform public.booking_buyer_ready(p_booking_id);
      when 'confirm_job_done' then
        perform public.booking_buyer_confirm_job_done(p_booking_id, p_state_version);
      when 'report_issue' then
        perform public.booking_dispute(p_booking_id, p_state_version, btrim(v_text));
      else
        -- Reschedule, rating and anything else that needs the app: a link, nothing changed.
        return jsonb_build_object('status', 'app_only');
    end case;
  exception when others then
    if sqlerrm like '%stale_state_version%' or sqlerrm like '%wrong_stage%' then
      return jsonb_build_object('status', 'stale', 'state_version',
        (select state_version from public.bookings where id = p_booking_id));
    end if;
    return jsonb_build_object('status', 'error',
      'code', coalesce(nullif(split_part(sqlerrm, ' ', 1), ''), 'failed'));
  end;

  v_result := case
    when v_pay is not null then jsonb_build_object('status', 'payment', 'payment', v_pay)
    else jsonb_build_object('status', 'ok') end;

  insert into public.booking_wa_taps (token_hash, booking_id, user_id, action, result)
  values (p_token_hash, p_booking_id, p_user_id, p_action, v_result)
  on conflict (token_hash) do nothing;

  return v_result;
end;
$$;
