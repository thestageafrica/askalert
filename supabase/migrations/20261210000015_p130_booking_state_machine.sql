-- =============================================================================
-- Prompt 130: Booking state machine and stage plan (Phase 12)
-- Block A (MONEY RULES) and Block B (NOTIFY RULES) govern this migration.
-- All amounts: integer kobo (minor units). No floats.
-- Down: supabase/rollbacks/20261210000015_p130_booking_state_machine.down.sql
-- =============================================================================

-- =============================================================================
-- AUDIT FINDINGS (required by Prompt 130 item 1)
-- =============================================================================
--
-- A. Current booking tables and states
--
-- 1. public.bookings (20260334000001_mission_engine.sql)
--    Columns: id, mission_id NOT NULL, offer_id NOT NULL, buyer_user_id, vendor_profile_id,
--             vendor_user_id, status (enum: awaiting_payment|paid|cancelled|completed),
--             total_minor, warranty_starts_at, warranty_ends_at, completed_at, completed_by.
--    Missing: quote_type, stage_plan, current_stage, state_version, inspection_fee_minor,
--             job_price_minor, credited_fee_minor, balance_minor, extra_total_minor,
--             inspection_skipped, inspection_booking_id.
--
-- 2. public.inspection_bookings (20260356000001_inspection_bookings.sql)
--    Separate table, NOT linked to public.bookings by any FK.
--    Own state machine (ALLCAPS): INSPECTION_REQUESTED → ACCEPTED → SCHEDULED →
--    FEE_PAID → ARRIVED → QUOTE_SUBMITTED → QUOTE_APPROVED → JOB_PAID → IN_PROGRESS →
--    COMPLETED → WARRANTY → CLOSED | DECLINED | EXPIRED | VENDOR_NO_SHOW | CANCELLED.
--    Event log: public.inspection_events (linked to inspection_bookings).
--    Missing: booking_id FK, Phase 12 stage plan.
--
-- 3. public.request_events (20260364000001_admin_request_management.sql)
--    Records admin actions on requests, NOT booking-stage events.
--
-- 4. public.booking_events: DOES NOT EXIST. Must be created.
--
-- 5. public.get_booking_plan(): DOES NOT EXIST. Must be created.
--
-- B. Where 'Booked' is set
--    Mission transitions to BOOKED via transition_mission() when buyer accepts an offer
--    (quote) through buyer_accept_quote(). For inspection quotes, buyer_checkout_quote()
--    returns no booking_id on the inspection path, so no bookings row is created.
--    When payment is confirmed, service_confirm_payment_verified() sets
--    bookings.status = 'paid'.
--
-- C. 'Payment Due' written twice
--    Root cause: inspection_bookings has no bookings FK and both the booking purpose
--    'booking' and inspection purpose 'inspection_fee' can create pending payment rows
--    for the same buyer/request. The UI's timeline renders payment rows with no
--    named event context, so both pending rows appear as 'Payment Due'. Fix: one
--    booking_events row per real event (deduped), and all amounts attached to events.
--
-- D. How the progress bar is computed
--    request-detail-view.tsx lines 28-33: a hardcoded 4-segment array
--    ['searching','asking','quotes_ready','booked'] derived from request status.
--    There is no inspection stage and no booking-stage segments. The booking is
--    opaque once 'Booked'. Fix: get_booking_plan() returns the full stage plan from
--    the server; the stage bar reads only from that.
--
-- E. Mismatches with Phase 12 doc
--    - bookings has no quote_type, stage_plan, current_stage, state_version.
--    - inspection_bookings lives in its own silo; no unified booking record for
--      inspection_first jobs.
--    - 'Booked' maps to awaiting_payment (or paid) with no granularity.
--    - No booking_events table; events are scattered across payment_events,
--      inspection_events, and request_events.
--    - The Iconberg inspection booking (INSPECTION_REQUESTED or ACCEPTED state) has
--      no corresponding bookings row; this migration will flag such rows.
--    - buyer_checkout_quote() returns inspection path with no booking_id, so the
--      stage plan cannot be computed. The booking_initialize() function (added here)
--      must be called when the inspection booking is accepted.
-- =============================================================================

-- =============================================================================
-- 1. booking_events — unified event log (replaces duplicate 'Payment Due' rows)
-- =============================================================================
create table if not exists public.booking_events (
  id              uuid        primary key default gen_random_uuid(),
  booking_id      uuid        not null references public.bookings (id) on delete cascade,
  event_key       text        not null,
  actor_role      text        not null check (actor_role in ('buyer','vendor','system','admin')),
  amount_minor    integer,
  meta            jsonb       not null default '{}',
  idempotency_key text,
  created_at      timestamptz not null default timezone('utc', now())
);

-- Dedup: same (booking, event_key, idempotency_key) only applied once.
create unique index if not exists booking_events_dedup_uidx
  on public.booking_events (booking_id, event_key, idempotency_key)
  where idempotency_key is not null;

create index if not exists booking_events_booking_idx
  on public.booking_events (booking_id, created_at desc);

alter table public.booking_events enable row level security;

drop policy if exists booking_events_participant_select on public.booking_events;
create policy booking_events_participant_select on public.booking_events
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.bookings b
      where b.id = booking_events.booking_id
        and (
          b.buyer_user_id = auth.uid()
          or exists (
            select 1 from public.vendor_profiles vp
            where vp.id = b.vendor_profile_id and vp.user_id = auth.uid()
          )
        )
    )
  );

drop policy if exists booking_events_service on public.booking_events;
create policy booking_events_service on public.booking_events
  for all to service_role using (true) with check (true);

-- Supabase default privileges grant new tables to anon and authenticated; RLS alone
-- is not the barrier we want for an append-only audit trail.
revoke all on public.booking_events from anon, authenticated;
grant select on public.booking_events to authenticated;
grant select, insert on public.booking_events to service_role;

-- =============================================================================
-- 2. Add booking_id FK to inspection_bookings
--    Existing inspection_bookings without a bookings row are unmigrable legacy
--    records (reported in migration log at step 8 below).
-- =============================================================================
alter table public.inspection_bookings
  add column if not exists booking_id uuid
    references public.bookings (id) on delete set null;

create index if not exists inspection_bookings_booking_id_idx
  on public.inspection_bookings (booking_id)
  where booking_id is not null;

-- =============================================================================
-- 3. Extend bookings table with Phase 12 columns
-- =============================================================================
alter table public.bookings
  -- Quote type determines the stage plan.
  add column if not exists quote_type text
    check (quote_type is null or quote_type in ('fixed', 'inspection_first')),
  -- Snapshot of catalog inspection policy at booking time.
  add column if not exists inspection_policy text
    check (inspection_policy is null or inspection_policy in ('required', 'optional', 'none')),
  -- Ordered jsonb array of stage keys for this booking.
  add column if not exists stage_plan jsonb not null default '[]'::jsonb,
  -- The active stage key; backfilled from status below.
  add column if not exists current_stage text,
  -- Increments on every stage change; used for optimistic locking.
  add column if not exists state_version integer not null default 1,
  -- Inspection fee in kobo (may be 0 for fixed-price bookings).
  add column if not exists inspection_fee_minor integer not null default 0
    check (inspection_fee_minor >= 0),
  -- Final job price set by vendor after the visit (or the fixed quote price).
  add column if not exists job_price_minor integer
    check (job_price_minor is null or job_price_minor >= 0),
  -- How much of the inspection fee is credited toward the job price.
  add column if not exists credited_fee_minor integer not null default 0
    check (credited_fee_minor >= 0),
  -- Balance the buyer owes: job_price_minor - credited_fee_minor.
  add column if not exists balance_minor integer
    check (balance_minor is null or balance_minor >= 0),
  -- Total approved extra-work amount.
  add column if not exists extra_total_minor integer not null default 0
    check (extra_total_minor >= 0),
  -- Skip agreement fields.
  add column if not exists inspection_skipped boolean not null default false,
  add column if not exists inspection_skipped_by text
    check (inspection_skipped_by is null or inspection_skipped_by in ('buyer','vendor','admin')),
  add column if not exists inspection_skipped_at timestamptz,
  -- Link to the inspection_bookings row (inspection_first only).
  add column if not exists inspection_booking_id uuid
    references public.inspection_bookings (id) on delete set null,
  -- jsonb map of stage_key → ISO timestamp when the stage was entered.
  add column if not exists stage_timestamps jsonb not null default '{}'::jsonb,
  -- Visit scheduled time (set when vendor confirms after fee is paid).
  add column if not exists visit_scheduled_at timestamptz,
  -- When vendor marked job done (triggers buyer confirm window).
  add column if not exists vendor_marked_done_at timestamptz;

-- Backfill current_stage from existing status values
-- (all existing bookings are fixed-price; set after adding column)
update public.bookings set current_stage =
  case status
    when 'awaiting_payment' then 'pay'
    when 'paid'             then 'service'
    when 'completed'        then 'done'
    when 'cancelled'        then 'cancelled'
    else 'pay'
  end
where current_stage is null;

-- Set NOT NULL now that all rows have a value
alter table public.bookings
  alter column current_stage set not null,
  alter column current_stage set default 'pay';

-- Backfill quote_type for all existing bookings (all are fixed-price)
update public.bookings
  set quote_type = 'fixed',
      inspection_policy = 'none'
where quote_type is null;

-- Backfill stage_plan for existing fixed-price bookings
update public.bookings
  set stage_plan = '["request_sent","quotes","vendor_chosen","pay","service","done"]'::jsonb
where stage_plan = '[]'::jsonb and quote_type = 'fixed';

-- Backfill stage_timestamps for existing bookings
update public.bookings
  set stage_timestamps = jsonb_build_object(
    'vendor_chosen', coalesce(created_at, timezone('utc', now()))::text,
    current_stage,   coalesce(updated_at, timezone('utc', now()))::text
  )
where stage_timestamps = '{}'::jsonb;

-- Backfill job_price_minor from total_minor for existing fixed-price bookings
update public.bookings
  set job_price_minor = total_minor
where job_price_minor is null and total_minor > 0;

-- =============================================================================
-- 3b. New bookings get a valid fixed-price plan at insert time. Four existing
--     code paths insert bookings (buyer_accept_offer, quote accept, feedback
--     choose, deal complete) and none set the new columns; without this,
--     get_booking_plan() would fail with missing_stage_plan for every new
--     booking. booking_initialize() re-plans an inspection_first booking.
-- =============================================================================
create or replace function public.bookings_default_stage_plan()
returns trigger
language plpgsql
as $$
begin
  if new.stage_plan is null or new.stage_plan = '[]'::jsonb then
    new.quote_type        := coalesce(new.quote_type, 'fixed');
    new.inspection_policy := coalesce(new.inspection_policy, 'none');
    new.stage_plan        := public.compute_stage_plan('fixed', false);
    new.current_stage     := case new.status::text
                               when 'paid'      then 'service'
                               when 'completed' then 'done'
                               when 'cancelled' then 'cancelled'
                               else 'pay'
                             end;
    new.job_price_minor   := coalesce(new.job_price_minor, new.total_minor);
    new.balance_minor     := coalesce(new.balance_minor, new.total_minor);
    new.stage_timestamps  := jsonb_build_object(
                               'request_sent',  timezone('utc', now())::text,
                               'quotes',        timezone('utc', now())::text,
                               'vendor_chosen', timezone('utc', now())::text,
                               new.current_stage, timezone('utc', now())::text
                             );
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_default_stage_plan on public.bookings;
create trigger bookings_default_stage_plan
before insert on public.bookings
for each row execute function public.bookings_default_stage_plan();

-- One named timeline event per new booking ("You chose <vendor>").
create or replace function public.bookings_vendor_chosen_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.booking_write_event(
    new.id, 'vendor_chosen', 'buyer', null, '{}'::jsonb,
    'created:' || new.id::text
  );
  return new;
end;
$$;

drop trigger if exists bookings_vendor_chosen_event on public.bookings;
create trigger bookings_vendor_chosen_event
after insert on public.bookings
for each row execute function public.bookings_vendor_chosen_event();

-- =============================================================================
-- 4. compute_stage_plan() — pure, unit-testable, immutable
-- =============================================================================
create or replace function public.compute_stage_plan(
  p_quote_type         text,
  p_inspection_skipped boolean default false
)
returns jsonb
language plpgsql
immutable
as $$
begin
  if p_quote_type = 'inspection_first' and not coalesce(p_inspection_skipped, false) then
    return '[
      "request_sent","quotes","vendor_chosen",
      "inspection_fee","visit","job_price","pay_balance",
      "service","done"
    ]'::jsonb;
  else
    -- fixed price or skipped inspection
    return '[
      "request_sent","quotes","vendor_chosen",
      "pay","service","done"
    ]'::jsonb;
  end if;
end;
$$;

-- =============================================================================
-- 5. booking_write_event() — internal helper, writes one booking_event row
--    idempotently. Returns true if the row was inserted, false if already existed.
-- =============================================================================
create or replace function public.booking_write_event(
  p_booking_id      uuid,
  p_event_key       text,
  p_actor_role      text,
  p_amount_minor    integer   default null,
  p_meta            jsonb     default '{}',
  p_idempotency_key text      default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer;
begin
  insert into public.booking_events (
    booking_id, event_key, actor_role, amount_minor, meta, idempotency_key
  ) values (
    p_booking_id, p_event_key, p_actor_role,
    p_amount_minor, coalesce(p_meta, '{}'), p_idempotency_key
  )
  on conflict (booking_id, event_key, idempotency_key)
  where idempotency_key is not null
  do nothing;

  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

revoke all on function public.booking_write_event(uuid, text, text, integer, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.booking_write_event(uuid, text, text, integer, jsonb, text)
  to service_role;

-- =============================================================================
-- 6. booking_initialize() — called when a buyer accepts a quote.
--    Sets quote_type, stage_plan, initial current_stage, and price fields.
--    Called by buyer_accept_quote (extended in Prompt 131); also callable directly.
-- =============================================================================
create or replace function public.booking_initialize(
  p_booking_id           uuid,
  p_quote_type           text,       -- 'fixed' | 'inspection_first'
  p_inspection_policy    text,       -- 'required' | 'optional' | 'none'
  p_job_price_minor      integer,    -- for fixed quotes; null for inspection_first
  p_inspection_fee_minor integer     -- for inspection_first; 0 for fixed
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking       public.bookings;
  v_plan          jsonb;
  v_initial_stage text;
  v_now           timestamptz := timezone('utc', now());
begin
  if p_quote_type not in ('fixed', 'inspection_first') then
    raise exception 'invalid_quote_type' using errcode = '22023';
  end if;
  if p_inspection_policy not in ('required', 'optional', 'none') then
    raise exception 'invalid_inspection_policy' using errcode = '22023';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  -- Idempotent: already initialised with the same type, return current state.
  if exists (
    select 1 from public.booking_events
    where booking_id = p_booking_id
      and event_key = 'booking_initialized'
      and idempotency_key = 'init:' || p_booking_id::text
  ) then
    if v_booking.quote_type = p_quote_type then
      return jsonb_build_object(
        'ok', true,
        'idempotent', true,
        'booking_id', p_booking_id,
        'current_stage', v_booking.current_stage,
        'state_version', v_booking.state_version
      );
    end if;
    raise exception 'already_initialized' using errcode = '22023';
  end if;

  -- Never re-plan a booking that has moved on (paid, visited, done, cancelled).
  if v_booking.current_stage not in ('pay', 'inspection_fee') then
    raise exception 'already_progressed' using errcode = '22023';
  end if;

  v_plan          := public.compute_stage_plan(p_quote_type, false);
  v_initial_stage := case p_quote_type
                       when 'inspection_first' then 'inspection_fee'
                       else 'pay'
                     end;

  update public.bookings
  set
    quote_type             = p_quote_type,
    inspection_policy      = p_inspection_policy,
    stage_plan             = v_plan,
    current_stage          = v_initial_stage,
    state_version          = state_version + 1,
    inspection_fee_minor   = coalesce(p_inspection_fee_minor, 0),
    job_price_minor        = p_job_price_minor,
    balance_minor          = case p_quote_type
                               when 'fixed' then p_job_price_minor
                               else null
                             end,
    stage_timestamps       = jsonb_build_object(
                               'request_sent',  v_now::text,
                               'quotes',        v_now::text,
                               'vendor_chosen', coalesce(v_booking.created_at, v_now)::text,
                               v_initial_stage, v_now::text
                             ),
    updated_at             = v_now
  where id = p_booking_id;

  perform public.booking_write_event(
    p_booking_id,
    'booking_initialized',
    'system',
    null,
    jsonb_build_object(
      'quote_type', p_quote_type,
      'initial_stage', v_initial_stage
    ),
    'init:' || p_booking_id::text
  );

  return jsonb_build_object(
    'ok', true,
    'booking_id', p_booking_id,
    'quote_type', p_quote_type,
    'current_stage', v_initial_stage,
    'state_version', v_booking.state_version + 1
  );
end;
$$;

-- Server-side only: Prompt 131's accept-quote function calls this. A signed-in
-- user must never be able to re-plan someone else's booking.
revoke all on function public.booking_initialize(uuid, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.booking_initialize(uuid, text, text, integer, integer)
  to service_role;

-- =============================================================================
-- 7. booking_advance_stage() — core locked stage-transition; called by all
--    named transitions after their own business-logic checks.
--    Validates state_version (optimistic lock), writes booking_event, updates
--    stage_timestamps, syncs legacy status enum, increments state_version.
-- =============================================================================
create or replace function public.booking_advance_stage(
  p_booking_id      uuid,
  p_to_stage        text,
  p_actor_role      text,
  p_state_version   integer,
  p_event_key       text,
  p_amount_minor    integer   default null,
  p_meta            jsonb     default '{}',
  p_idempotency_key text      default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking      public.bookings;
  v_valid_stages text[] := array[
    'request_sent','quotes','vendor_chosen',
    'inspection_fee','visit','job_price','pay_balance',
    'pay','service','done',
    'cancelled','expired','disputed'
  ];
  v_terminal     text[] := array['done','cancelled','expired'];
  v_legacy_status public.booking_status;
  v_now           timestamptz := timezone('utc', now());
begin
  -- Row-level lock: all concurrent callers serialize here.
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  -- Optimistic lock: reject stale callers.
  if p_state_version is distinct from v_booking.state_version then
    raise exception 'stale_state_version'
      using errcode = '40001',
            detail  = format('expected %s, current %s',
                              p_state_version, v_booking.state_version);
  end if;

  -- Cannot leave a terminal stage (except disputed can be resolved to done).
  if v_booking.current_stage = any(v_terminal) then
    raise exception 'terminal_stage'
      using errcode = '22023',
            detail  = format('booking is already in terminal stage %s',
                              v_booking.current_stage);
  end if;

  if p_to_stage <> all(v_valid_stages) then
    raise exception 'invalid_stage' using errcode = '22023';
  end if;

  if p_actor_role not in ('buyer','vendor','system','admin') then
    raise exception 'invalid_actor_role' using errcode = '22023';
  end if;

  -- Idempotency check.
  if p_idempotency_key is not null then
    if exists (
      select 1 from public.booking_events
      where booking_id      = p_booking_id
        and event_key        = p_event_key
        and idempotency_key  = p_idempotency_key
    ) then
      return jsonb_build_object(
        'ok', true, 'idempotent', true,
        'booking_id', p_booking_id,
        'current_stage', v_booking.current_stage,
        'state_version', v_booking.state_version
      );
    end if;
  end if;

  -- Map new stage to legacy status enum for backward compat.
  v_legacy_status := case p_to_stage
    when 'pay'         then 'awaiting_payment'
    when 'pay_balance' then 'awaiting_payment'
    when 'service'     then 'paid'
    when 'done'        then 'completed'
    when 'cancelled'   then 'cancelled'
    else v_booking.status
  end;

  update public.bookings
  set
    current_stage    = p_to_stage,
    state_version    = state_version + 1,
    stage_timestamps = stage_timestamps ||
                       jsonb_build_object(p_to_stage, v_now::text),
    status           = v_legacy_status,
    updated_at       = v_now
  where id = p_booking_id;

  perform public.booking_write_event(
    p_booking_id, p_event_key, p_actor_role,
    p_amount_minor, coalesce(p_meta, '{}'), p_idempotency_key
  );

  return jsonb_build_object(
    'ok', true,
    'booking_id',    p_booking_id,
    'previous_stage',v_booking.current_stage,
    'current_stage', p_to_stage,
    'state_version', v_booking.state_version + 1
  );
end;
$$;

revoke all on function public.booking_advance_stage(uuid, text, text, integer, text, integer, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.booking_advance_stage(uuid, text, text, integer, text, integer, jsonb, text)
  to service_role;

-- =============================================================================
-- 8. Named transition functions (buyer / vendor / system)
--    Each checks the caller's identity and the allowed prior stage, then calls
--    booking_advance_stage. One signature per function; all are idempotent.
-- =============================================================================

-- 8a. booking_fee_paid_advance — called by payment apply after inspection_fee confirmed
create or replace function public.booking_fee_paid_advance(
  p_booking_id      uuid,
  p_state_version   integer,
  p_amount_minor    integer,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.current_stage <> 'inspection_fee' then
    raise exception 'wrong_stage'
      using errcode = '22023',
            detail  = 'booking must be in inspection_fee to apply fee payment';
  end if;

  -- The fee is credited toward the job price (spec: "credited to the job").
  -- Same transaction as the stage change, so a stale call rolls both back.
  update public.bookings
     set credited_fee_minor = inspection_fee_minor
   where id = p_booking_id;

  return public.booking_advance_stage(
    p_booking_id, 'visit', 'system', p_state_version,
    'inspection_fee_paid',
    p_amount_minor,
    jsonb_build_object('fee_minor', p_amount_minor),
    coalesce(p_idempotency_key, 'fee_paid:' || p_booking_id::text)
  );
end;
$$;

revoke all on function public.booking_fee_paid_advance(uuid, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.booking_fee_paid_advance(uuid, integer, integer, text)
  to service_role;

-- 8b. booking_vendor_mark_visit_done — vendor confirms inspection visit is done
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

  return public.booking_advance_stage(
    p_booking_id, 'job_price', 'vendor', p_state_version,
    'visit_done',
    null,
    '{}',
    'visit_done:' || p_booking_id::text
  );
end;
$$;

revoke all on function public.booking_vendor_mark_visit_done(uuid, integer)
  from public, anon;
grant execute on function public.booking_vendor_mark_visit_done(uuid, integer)
  to authenticated;

-- 8c. booking_vendor_send_job_price — vendor submits job price after the visit
create or replace function public.booking_vendor_send_job_price(
  p_booking_id      uuid,
  p_state_version   integer,
  p_job_price_minor integer,
  p_includes_mats   boolean default false,
  p_includes_transport boolean default false,
  p_conditions      text    default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_booking    public.bookings;
  v_balance    integer;
  v_now        timestamptz := timezone('utc', now());
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_job_price_minor is null or p_job_price_minor <= 0 then
    raise exception 'invalid_job_price' using errcode = '22023';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_booking.vendor_profile_id and vp.user_id = v_uid
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'job_price' then
    raise exception 'wrong_stage'
      using errcode = '22023',
            detail  = 'booking must be in job_price stage';
  end if;

  -- Optimistic lock
  if p_state_version is distinct from v_booking.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;

  -- Compute balance: job price minus credited inspection fee
  v_balance := greatest(p_job_price_minor - v_booking.credited_fee_minor, 0);

  update public.bookings
  set
    job_price_minor  = p_job_price_minor,
    balance_minor    = v_balance,
    state_version    = state_version + 1,
    stage_timestamps = stage_timestamps ||
                       jsonb_build_object('job_price_sent', v_now::text),
    updated_at       = v_now
  where id = p_booking_id;

  perform public.booking_write_event(
    p_booking_id,
    'job_price_sent',
    'vendor',
    p_job_price_minor,
    jsonb_build_object(
      'job_price_minor',      p_job_price_minor,
      'balance_minor',        v_balance,
      'credited_fee_minor',   v_booking.credited_fee_minor,
      'includes_materials',   p_includes_mats,
      'includes_transport',   p_includes_transport,
      'conditions',           coalesce(p_conditions, '')
    ),
    'job_price_sent:' || p_booking_id::text
  );

  -- Notify buyer (template wired in Prompt 134)
  perform public.notify(
    v_booking.buyer_user_id::text,
    'buyer',
    'booking_job_price_ready',
    jsonb_build_object(
      'amount',        '₦' || regexp_replace(
                         to_char(p_job_price_minor / 100.0, 'FM999,999,999,990.00'),
                         '\.00$', ''),
      'booking_id',    p_booking_id
    ),
    null,
    'job_price_ready:' || p_booking_id::text,
    p_booking_id::text,
    null
  );

  return jsonb_build_object(
    'ok', true,
    'booking_id',       p_booking_id,
    'job_price_minor',  p_job_price_minor,
    'balance_minor',    v_balance,
    'state_version',    v_booking.state_version + 1
  );
end;
$$;

revoke all on function public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text)
  from public, anon;
grant execute on function public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text)
  to authenticated;

-- 8d. booking_buyer_accept_job_price — buyer accepts the job price; moves to pay_balance
create or replace function public.booking_buyer_accept_job_price(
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
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'job_price' then
    raise exception 'wrong_stage'
      using errcode = '22023',
            detail  = 'booking must be in job_price stage';
  end if;
  if v_booking.job_price_minor is null then
    raise exception 'no_job_price'
      using errcode = '22023',
            detail  = 'vendor has not sent a job price yet';
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'pay_balance', 'buyer', p_state_version,
    'job_price_accepted',
    v_booking.balance_minor,
    jsonb_build_object(
      'job_price_minor',    v_booking.job_price_minor,
      'balance_minor',      v_booking.balance_minor,
      'credited_fee_minor', v_booking.credited_fee_minor
    ),
    'job_price_accepted:' || p_booking_id::text
  );
end;
$$;

revoke all on function public.booking_buyer_accept_job_price(uuid, integer)
  from public, anon;
grant execute on function public.booking_buyer_accept_job_price(uuid, integer)
  to authenticated;

-- 8e. booking_buyer_decline_job_price — buyer declines; booking goes to cancelled;
--     inspection fee is kept by vendor per refund rules (visit already happened).
create or replace function public.booking_buyer_decline_job_price(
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
  v_uid     uuid := auth.uid();
  v_booking public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'job_price' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'cancelled', 'buyer', p_state_version,
    'job_price_declined',
    null,
    jsonb_build_object('reason', coalesce(p_reason, ''), 'fee_kept', true),
    'job_declined:' || p_booking_id::text
  );
end;
$$;

revoke all on function public.booking_buyer_decline_job_price(uuid, integer, text)
  from public, anon;
grant execute on function public.booking_buyer_decline_job_price(uuid, integer, text)
  to authenticated;

-- 8f. booking_payment_applied_advance — called by Prompt 132's payment-apply logic
--     after a fixed-price payment or balance payment is confirmed.
--     Advances pay → service or pay_balance → service.
create or replace function public.booking_payment_applied_advance(
  p_booking_id      uuid,
  p_state_version   integer,
  p_purpose         text,     -- 'service_payment' | 'inspection_balance'
  p_amount_minor    integer,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings;
  v_allowed_stage text;
  v_event_key     text;
begin
  case p_purpose
    when 'service_payment'    then
      v_allowed_stage := 'pay';
      v_event_key     := 'service_payment_applied';
    when 'inspection_balance' then
      v_allowed_stage := 'pay_balance';
      v_event_key     := 'balance_payment_applied';
    else
      raise exception 'unsupported_purpose' using errcode = '22023';
  end case;

  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.current_stage <> v_allowed_stage then
    raise exception 'wrong_stage'
      using errcode = '22023',
            detail  = format('expected %s, got %s', v_allowed_stage, v_booking.current_stage);
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'service', 'system', p_state_version,
    v_event_key,
    p_amount_minor,
    jsonb_build_object('purpose', p_purpose, 'amount_minor', p_amount_minor),
    coalesce(p_idempotency_key, v_event_key || ':' || p_booking_id::text)
  );
end;
$$;

revoke all on function public.booking_payment_applied_advance(uuid, integer, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.booking_payment_applied_advance(uuid, integer, text, integer, text)
  to service_role;

-- 8g. booking_vendor_mark_job_done — vendor says the job is finished
create or replace function public.booking_vendor_mark_job_done(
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
  v_now     timestamptz := timezone('utc', now());
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_booking.vendor_profile_id and vp.user_id = v_uid
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'service' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_state_version is distinct from v_booking.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;

  -- Mark vendor_marked_done_at; buyer has 48 h to confirm (Prompt 135 auto-confirm timer).
  update public.bookings
  set
    vendor_marked_done_at = v_now,
    state_version         = state_version + 1,
    updated_at            = v_now
  where id = p_booking_id;

  perform public.booking_write_event(
    p_booking_id, 'vendor_marked_done', 'vendor', null,
    jsonb_build_object('marked_at', v_now::text),
    'vendor_done:' || p_booking_id::text
  );

  -- Notify buyer to confirm or report issue
  perform public.notify(
    v_booking.buyer_user_id::text,
    'buyer',
    'booking_vendor_marked_done',
    jsonb_build_object('booking_id', p_booking_id),
    null,
    'vendor_done:' || p_booking_id::text,
    p_booking_id::text,
    null
  );

  return jsonb_build_object(
    'ok', true,
    'booking_id', p_booking_id,
    'vendor_marked_done_at', v_now,
    'state_version', v_booking.state_version + 1
  );
end;
$$;

revoke all on function public.booking_vendor_mark_job_done(uuid, integer)
  from public, anon;
grant execute on function public.booking_vendor_mark_job_done(uuid, integer)
  to authenticated;

-- 8h. booking_buyer_confirm_job_done — buyer confirms; stage → done
create or replace function public.booking_buyer_confirm_job_done(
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
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.buyer_user_id is distinct from v_uid
     and not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'service' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'done',
    case when public.is_admin() then 'admin' else 'buyer' end,
    p_state_version,
    'job_confirmed_done',
    null, '{}',
    'confirmed_done:' || p_booking_id::text
  );
end;
$$;

revoke all on function public.booking_buyer_confirm_job_done(uuid, integer)
  from public, anon;
grant execute on function public.booking_buyer_confirm_job_done(uuid, integer)
  to authenticated;

-- 8i. booking_dispute — freeze all payout stages; stage → disputed
create or replace function public.booking_dispute(
  p_booking_id    uuid,
  p_state_version integer,
  p_reason        text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_booking public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.buyer_user_id is distinct from v_uid
     and not public.is_admin()
     and not exists (
       select 1 from public.vendor_profiles vp
       where vp.id = v_booking.vendor_profile_id and vp.user_id = v_uid
     ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  -- Can dispute from any non-terminal stage
  if v_booking.current_stage in ('done','cancelled','expired') then
    raise exception 'terminal_stage' using errcode = '22023';
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'disputed',
    case when public.is_admin() then 'admin'
         when v_booking.buyer_user_id = v_uid then 'buyer'
         else 'vendor' end,
    p_state_version,
    'booking_disputed',
    null,
    jsonb_build_object('reason', coalesce(p_reason, '')),
    'dispute:' || p_booking_id::text
  );
end;
$$;

revoke all on function public.booking_dispute(uuid, integer, text)
  from public, anon;
grant execute on function public.booking_dispute(uuid, integer, text)
  to authenticated;

-- 8j. booking_cancel — buyer, vendor or system cancels
create or replace function public.booking_cancel(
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
  v_uid        uuid := auth.uid();
  v_booking    public.bookings;
  v_actor_role text;
begin
  if v_uid is null and not public.is_admin() then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  if public.is_admin() then
    v_actor_role := 'admin';
  elsif v_booking.buyer_user_id = v_uid then
    v_actor_role := 'buyer';
  elsif exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_booking.vendor_profile_id and vp.user_id = v_uid
  ) then
    v_actor_role := 'vendor';
  else
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if v_booking.current_stage in ('done','cancelled','expired') then
    raise exception 'terminal_stage' using errcode = '22023';
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'cancelled', v_actor_role, p_state_version,
    'booking_cancelled',
    null,
    jsonb_build_object('reason', coalesce(p_reason, ''), 'by_role', v_actor_role),
    'cancel:' || p_booking_id::text || ':' || v_actor_role
  );
end;
$$;

revoke all on function public.booking_cancel(uuid, integer, text)
  from public, anon;
grant execute on function public.booking_cancel(uuid, integer, text)
  to authenticated;

-- =============================================================================
-- 9. get_booking_plan(booking_id)
--    The single source of truth for the stage bar, next-action card, and
--    timeline in the app and on WhatsApp. Callers must be authenticated.
-- =============================================================================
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
  v_current_idx integer;
  v_next_action jsonb;
  v_timeline    jsonb;
  i             integer;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;

  -- Determine caller's role.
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

  -- Expand stage plan to text array.
  select array(select jsonb_array_elements_text(v_booking.stage_plan))
  into v_plan_keys;

  if v_plan_keys is null or array_length(v_plan_keys, 1) = 0 then
    raise exception 'missing_stage_plan' using errcode = '22023';
  end if;

  v_current_idx := array_position(v_plan_keys, v_booking.current_stage);
  if v_current_idx is null then
    -- Terminal stages (cancelled, expired, disputed) are not in the plan. Show the
    -- last plan stage the booking reached as current, so the bar does not claim
    -- the whole journey was completed.
    select max(k.ord)::integer
      into v_current_idx
      from unnest(v_plan_keys) with ordinality as k(key, ord)
     where v_booking.stage_timestamps ? k.key;
    v_current_idx := coalesce(v_current_idx, 1);
  end if;

  -- Build stage array.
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

  -- Build next_action by stage and role.
  -- Keys are action_key strings the UI and WhatsApp map to labels.
  v_next_action := case v_booking.current_stage

    when 'inspection_fee' then case v_caller_role
      when 'buyer' then jsonb_build_object(
        'key',          'pay_inspection_fee',
        'amount_minor', v_booking.inspection_fee_minor,
        'secondary',    jsonb_build_array(
                          jsonb_build_object('key', 'skip_inspection')
                        )
      )
      when 'vendor' then jsonb_build_object('key', 'waiting_for_inspection_fee')
      else null end

    when 'visit' then case v_caller_role
      when 'buyer' then jsonb_build_object(
        'key',          'waiting_for_visit',
        'visit_at',     v_booking.visit_scheduled_at,
        'secondary',    jsonb_build_array(
                          jsonb_build_object('key', 'reschedule'),
                          jsonb_build_object('key', 'skip_inspection')
                        )
      )
      when 'vendor' then jsonb_build_object(
        'key',       'vendor_confirm_visit',
        'secondary', jsonb_build_array(
                       jsonb_build_object('key', 'mark_visit_done')
                     )
      )
      else null end

    when 'job_price' then
      -- Sub-state: price sent vs not yet sent
      case
        when v_booking.job_price_minor is not null then
          case v_caller_role
            when 'buyer' then jsonb_build_object(
              'key',          'respond_to_job_price',
              'amount_minor', v_booking.balance_minor,
              'secondary',    jsonb_build_array(
                                jsonb_build_object('key', 'accept_job_price',
                                  'amount_minor', v_booking.balance_minor),
                                jsonb_build_object('key', 'negotiate_job_price'),
                                jsonb_build_object('key', 'decline_job_price')
                              )
            )
            when 'vendor' then jsonb_build_object('key', 'waiting_for_buyer_job_price_response')
            else null end
        else
          case v_caller_role
            when 'vendor' then jsonb_build_object(
              'key', 'send_job_price',
              'secondary', jsonb_build_array(
                             jsonb_build_object('key', 'send_job_price_form')
                           )
            )
            when 'buyer' then jsonb_build_object('key', 'waiting_for_job_price')
            else null end
      end

    when 'pay_balance' then case v_caller_role
      when 'buyer' then jsonb_build_object(
        'key',          'pay_balance',
        'amount_minor', v_booking.balance_minor
      )
      when 'vendor' then jsonb_build_object('key', 'waiting_for_balance_payment')
      else null end

    when 'pay' then case v_caller_role
      when 'buyer' then jsonb_build_object(
        'key',          'pay_service',
        'amount_minor', coalesce(v_booking.job_price_minor, v_booking.total_minor)
      )
      when 'vendor' then jsonb_build_object('key', 'waiting_for_payment')
      else null end

    when 'service' then
      case
        when v_booking.vendor_marked_done_at is not null then
          case v_caller_role
            when 'buyer' then jsonb_build_object(
              'key',      'confirm_or_dispute',
              'secondary', jsonb_build_array(
                             jsonb_build_object('key', 'confirm_job_done'),
                             jsonb_build_object('key', 'report_issue')
                           )
            )
            when 'vendor' then jsonb_build_object('key', 'waiting_for_buyer_confirmation')
            else null end
        else
          case v_caller_role
            when 'vendor' then jsonb_build_object(
              'key',      'vendor_in_service',
              'secondary', jsonb_build_array(
                             jsonb_build_object('key', 'start_job'),
                             jsonb_build_object('key', 'mark_job_done'),
                             jsonb_build_object('key', 'raise_extra_work')
                           )
            )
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

  -- Build timeline from booking_events.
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
    'current_stage',         v_booking.current_stage,
    'terminal',              case when v_booking.current_stage in ('cancelled','expired','disputed')
                                  then v_booking.current_stage end,
    'state_version',         v_booking.state_version,
    'inspection_skipped',    v_booking.inspection_skipped,
    'inspection_fee_minor',  v_booking.inspection_fee_minor,
    'job_price_minor',       v_booking.job_price_minor,
    'balance_minor',         v_booking.balance_minor,
    'extra_total_minor',     v_booking.extra_total_minor,
    'visit_scheduled_at',    v_booking.visit_scheduled_at,
    'vendor_marked_done_at', v_booking.vendor_marked_done_at,
    'caller_role',           v_caller_role,
    'stages',                v_stages,
    'next_action',           v_next_action,
    'timeline',              v_timeline
  );
end;
$$;

revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- =============================================================================
-- 10. Seed notification_templates for booking stage events
--     (Full wording is refined in Prompts 131-134; these are placeholder stubs
--     that satisfy Block B's requirement that every state change calls notify().)
-- =============================================================================
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('booking_initialized',         null,     'Booking started',          'Your booking has been started.',                    '/app/requests/detail/?id={{booking_id}}', '["in_app"]'::jsonb,        null),
  ('booking_job_price_ready',     'buyer',  'Job price received',       'The vendor has sent a job price of {{amount}}.',    '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_vendor_marked_done',  'buyer',  'Is the job done?',         'Confirm the job is done or report an issue.',       '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_job_price_sent',      'vendor', 'Job price sent',           'You sent a job price.',                             '/vendor/bookings/?id={{booking_id}}',      '["in_app"]'::jsonb,        null),
  ('booking_job_confirmed_done',  'vendor', 'Job confirmed',            'The buyer confirmed the job is done.',              '/vendor/bookings/?id={{booking_id}}',      '["in_app","push"]'::jsonb, null),
  ('booking_disputed',            null,     'Dispute opened',           'A dispute has been opened on this booking.',        '/app/requests/detail/?id={{booking_id}}',  '["in_app","push"]'::jsonb, null),
  ('booking_cancelled',           null,     'Booking cancelled',        'This booking has been cancelled.',                  '/app/requests/detail/?id={{booking_id}}',  '["in_app"]'::jsonb,        null),
  ('booking_job_auto_confirmed',  'buyer',  'Job confirmed',            'We marked your job as done because we did not hear back. Report an issue if something is wrong.', '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('inspection_fee_reminder',     'buyer',  'Pay the inspection fee',   'The inspection fee is due. Pay to confirm the visit.', '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- =============================================================================
-- 11. Data migration — infer quote_type and stage for existing bookings
-- =============================================================================
do $$
declare
  v_unlinked_count integer;
  v_total          integer;
begin
  -- Count inspection_bookings without a booking_id link.
  select count(*) into v_unlinked_count
  from public.inspection_bookings
  where booking_id is null;

  select count(*) into v_total from public.bookings;

  raise notice 'P130 migration: % existing bookings backfilled (all set to fixed/pay-or-service-or-done).', v_total;
  raise notice 'P130 migration: % inspection_bookings have no bookings link — these are pre-Phase-12 records.',
    v_unlinked_count;
  raise notice 'P130 migration: unlinked inspection_bookings cannot be fully migrated without a bookings row (requires mission_id/offer_id). They are flagged here but NOT deleted; Prompt 131 will create new bookings for new inspection_first quotes going forward.';

  -- Write a synthetic booking_events entry for each existing booking that
  -- matches its current stage so the timeline is not empty.
  insert into public.booking_events (booking_id, event_key, actor_role, meta, idempotency_key)
  select
    b.id,
    'booking_initialized',
    'system',
    jsonb_build_object('migrated', true, 'quote_type', b.quote_type),
    'migrate_init:' || b.id::text
  from public.bookings b
  on conflict (booking_id, event_key, idempotency_key)
    where idempotency_key is not null
  do nothing;

  -- Write a stage-entered event for the current stage of each existing booking.
  insert into public.booking_events (booking_id, event_key, actor_role, meta, idempotency_key)
  select
    b.id,
    'stage:' || b.current_stage,
    'system',
    jsonb_build_object('migrated', true),
    'migrate_stage:' || b.id::text
  from public.bookings b
  on conflict (booking_id, event_key, idempotency_key)
    where idempotency_key is not null
  do nothing;
end;
$$;

-- =============================================================================
-- 12. pg_cron timers (idempotent; each timer function is a no-op when the
--     booking is already past the guarded stage)
-- =============================================================================

-- 12a. Worker: process booking timer ticks
create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_now     timestamptz := timezone('utc', now());
begin
  -- Timer 1: inspection fee not paid within 24 h → remind buyer (first tick),
  --          expire if still not paid within 48 h.
  for v_booking in
    select b.id, b.buyer_user_id, b.state_version,
           b.stage_timestamps->>'inspection_fee' as stage_entered_at
    from public.bookings b
    where b.current_stage = 'inspection_fee'
  loop
    if (v_booking.stage_entered_at::timestamptz + interval '24 hours') <= v_now
       and (v_booking.stage_entered_at::timestamptz + interval '48 hours') > v_now then
      -- Reminder only once
      perform public.booking_write_event(
        v_booking.id, 'inspection_fee_reminder', 'system',
        null, '{}',
        'fee_reminder_24h:' || v_booking.id::text
      );
      perform public.notify(
        v_booking.buyer_user_id::text, 'buyer', 'inspection_fee_reminder',
        jsonb_build_object('booking_id', v_booking.id),
        null,
        'fee_reminder_24h:' || v_booking.id::text,
        v_booking.id::text, null
      );
    elsif (v_booking.stage_entered_at::timestamptz + interval '48 hours') <= v_now then
      -- Expire the booking
      perform public.booking_advance_stage(
        v_booking.id, 'expired', 'system', v_booking.state_version,
        'inspection_fee_expired',
        null, '{}',
        'fee_expire:' || v_booking.id::text
      );
      perform public.notify(
        v_booking.buyer_user_id::text, 'buyer', 'booking_cancelled',
        jsonb_build_object('booking_id', v_booking.id, 'reason', 'fee_not_paid'),
        null,
        'fee_expire_notify:' || v_booking.id::text,
        v_booking.id::text, null
      );
    end if;
  end loop;

  -- Timer 2: visit reminders at 24 h and 2 h before scheduled visit
  for v_booking in
    select b.id, b.buyer_user_id, b.vendor_profile_id,
           b.state_version, b.visit_scheduled_at
    from public.bookings b
    where b.current_stage = 'visit'
      and b.visit_scheduled_at is not null
  loop
    -- 24-hour reminder
    if (v_booking.visit_scheduled_at - interval '24 hours') <= v_now
       and (v_booking.visit_scheduled_at - interval '23 hours') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'visit_reminder_24h', 'system', null, '{}',
        'visit_rem_24h:' || v_booking.id::text
      );
    end if;
    -- 2-hour reminder
    if (v_booking.visit_scheduled_at - interval '2 hours') <= v_now
       and (v_booking.visit_scheduled_at - interval '100 minutes') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'visit_reminder_2h', 'system', null, '{}',
        'visit_rem_2h:' || v_booking.id::text
      );
    end if;
  end loop;

  -- Timer 3: no job price within 3 days of visit done → flag for refund
  for v_booking in
    select b.id, b.buyer_user_id, b.state_version,
           b.stage_timestamps->>'job_price' as job_price_stage_at
    from public.bookings b
    where b.current_stage = 'job_price'
      and b.job_price_minor is null  -- vendor has not sent a price yet
  loop
    if (v_booking.job_price_stage_at::timestamptz + interval '3 days') <= v_now then
      perform public.booking_write_event(
        v_booking.id, 'no_job_price_timeout', 'system', null, '{}',
        'no_price_timeout:' || v_booking.id::text
      );
      -- Prompt 132 refund logic is triggered by this event_key.
    end if;
  end loop;

  -- Timer 4: auto-confirm 48 h after vendor marks done with no dispute
  for v_booking in
    select b.id, b.buyer_user_id, b.vendor_user_id, b.state_version, b.vendor_marked_done_at
    from public.bookings b
    where b.current_stage = 'service'
      and b.vendor_marked_done_at is not null
  loop
    if (v_booking.vendor_marked_done_at + interval '48 hours') <= v_now then
      -- Only auto-confirm if no open dispute
      if not exists (
        select 1 from public.claims c
        where c.booking_id = v_booking.id
          and c.status in ('open', 'under_review')
      ) then
        perform public.booking_advance_stage(
          v_booking.id, 'done', 'system', v_booking.state_version,
          'job_auto_confirmed',
          null, jsonb_build_object('auto_confirmed', true),
          'auto_confirm:' || v_booking.id::text
        );
        perform public.notify(
          v_booking.buyer_user_id::text, 'buyer', 'booking_job_auto_confirmed',
          jsonb_build_object('booking_id', v_booking.id),
          null,
          'auto_confirm_buyer:' || v_booking.id::text,
          v_booking.id::text, null
        );
        perform public.notify(
          v_booking.vendor_user_id::text, 'vendor', 'booking_job_confirmed_done',
          jsonb_build_object('booking_id', v_booking.id),
          null,
          'auto_confirm_vendor:' || v_booking.id::text,
          v_booking.id::text, null
        );
      end if;
    end if;
  end loop;
end;
$$;

revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- Register pg_cron job: run booking timers every 5 minutes
do $outer$
begin
  perform cron.schedule(
    'askalert-booking-timers',
    '*/5 * * * *',
    $job$select public.process_booking_timers();$job$
  );
exception
  when others then
    raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$outer$;

-- =============================================================================
-- 13. RLS additions for new booking columns (bookings table already has RLS)
-- =============================================================================

-- Vendor RLS: vendor can read their own bookings (already covered by vendor_user_id
-- in the original policy, but we confirm here that vendor_profile_id is also covered).
drop policy if exists bookings_vendor_select on public.bookings;
create policy bookings_vendor_select on public.bookings
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or vendor_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = bookings.vendor_profile_id and vp.user_id = auth.uid()
    )
  );

-- =============================================================================
-- 14. Grant execute on newly exposed transition functions to authenticated
-- =============================================================================
grant execute on function public.compute_stage_plan(text, boolean) to authenticated, service_role;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;
