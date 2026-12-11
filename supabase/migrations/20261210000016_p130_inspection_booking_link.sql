-- =============================================================================
-- Prompt 130 (part 2): link inspection bookings to the booking state machine
-- Block A (MONEY RULES) and Block B (NOTIFY RULES) govern this migration.
-- All amounts: integer kobo. Server decides every amount.
-- Down: supabase/rollbacks/20261210000016_p130_inspection_booking_link.down.sql
--
-- Why: an accepted inspection quote creates a public.inspection_bookings row and
-- NO public.bookings row, so the stage plan, the next action and the timeline
-- cannot exist for it. The inspection quote carries quote_id, and the quote
-- carries the mission and the offer, so the booking row can be INFERRED exactly,
-- not guessed. Anything that cannot be inferred is written to
-- booking_migration_report and left alone.
--
-- Until Prompts 131 and 132 replace the old inspection payment functions, this
-- migration keeps the booking in step with inspection_bookings.state (a mirror),
-- and blocks the old plain 'booking' payment on an inspection-first booking.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Report of what could not be inferred or mirrored. Admin read only.
-- ---------------------------------------------------------------------------
create table if not exists public.booking_migration_report (
  id                    uuid        primary key default gen_random_uuid(),
  inspection_booking_id uuid        not null references public.inspection_bookings (id) on delete cascade,
  reason                text        not null,
  detail                jsonb       not null default '{}'::jsonb,
  created_at            timestamptz not null default timezone('utc', now()),
  unique (inspection_booking_id, reason)
);

alter table public.booking_migration_report enable row level security;

drop policy if exists booking_migration_report_admin on public.booking_migration_report;
create policy booking_migration_report_admin on public.booking_migration_report
  for select to authenticated using (public.is_admin());

drop policy if exists booking_migration_report_service on public.booking_migration_report;
create policy booking_migration_report_service on public.booking_migration_report
  for all to service_role using (true) with check (true);

revoke all on public.booking_migration_report from anon, authenticated;
grant select on public.booking_migration_report to authenticated;
grant select, insert, update, delete on public.booking_migration_report to service_role;

-- ---------------------------------------------------------------------------
-- 2. Pure mappings from the old inspection state
-- ---------------------------------------------------------------------------
create or replace function public.booking_stage_for_inspection_state(
  p_state             text,
  p_closed_from_quote boolean default false
)
returns text
language sql
immutable
as $$
  select case p_state
    when 'INSPECTION_REQUESTED' then 'inspection_fee'
    when 'ACCEPTED'             then 'inspection_fee'
    when 'SCHEDULED'            then 'inspection_fee'
    when 'FEE_PAID'             then 'visit'
    when 'ARRIVED'              then 'visit'
    when 'QUOTE_SUBMITTED'      then 'job_price'
    when 'QUOTE_APPROVED'       then 'pay_balance'
    when 'JOB_PAID'             then 'service'
    when 'IN_PROGRESS'          then 'service'
    when 'COMPLETED'            then 'done'
    when 'WARRANTY'             then 'done'
    -- 'close' from QUOTE_SUBMITTED means the buyer never approved the job price.
    when 'CLOSED'               then case when coalesce(p_closed_from_quote, false) then 'cancelled' else 'done' end
    when 'EXPIRED'              then 'expired'
    when 'DECLINED'             then 'cancelled'
    when 'CANCELLED'            then 'cancelled'
    when 'VENDOR_NO_SHOW'       then 'cancelled'
    when 'BUYER_NO_SHOW'        then 'cancelled'
    else null
  end;
$$;

create or replace function public.booking_status_for_stage(p_stage text)
returns public.booking_status
language sql
immutable
as $$
  select case p_stage
    when 'service'   then 'paid'
    when 'done'      then 'completed'
    when 'cancelled' then 'cancelled'
    when 'expired'   then 'cancelled'
    else 'awaiting_payment'
  end::public.booking_status;
$$;

create or replace function public.booking_report_unlinked(
  p_ib_id  uuid,
  p_reason text,
  p_detail jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.booking_migration_report (inspection_booking_id, reason, detail)
  values (p_ib_id, p_reason, coalesce(p_detail, '{}'::jsonb))
  on conflict (inspection_booking_id, reason) do update
    set detail = excluded.detail, created_at = timezone('utc', now());
$$;

revoke all on function public.booking_report_unlinked(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.booking_report_unlinked(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 3. booking_link_inspection(): create and link the booking row for one
--    inspection booking. Infers; never guesses. Idempotent.
-- ---------------------------------------------------------------------------
create or replace function public.booking_link_inspection(p_ib_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ib          public.inspection_bookings;
  v_q           public.quotes;
  v_vendor_user uuid;
  v_closed_q    boolean;
  v_stage       text;
  v_paid        boolean;
  v_fee         integer;
  v_job         integer;
  v_credit      integer;
  v_booking_id  uuid;
  v_submitted   timestamptz;
  v_ts          jsonb;
  v_beyond_visit boolean;
begin
  select * into v_ib from public.inspection_bookings where id = p_ib_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'inspection_not_found');
  end if;
  if v_ib.booking_id is not null then
    return jsonb_build_object('ok', true, 'idempotent', true, 'booking_id', v_ib.booking_id);
  end if;

  if v_ib.quote_id is null then
    perform public.booking_report_unlinked(p_ib_id, 'no_quote_link',
      jsonb_build_object('state', v_ib.state));
    return jsonb_build_object('ok', false, 'reason', 'no_quote_link');
  end if;

  select * into v_q from public.quotes where id = v_ib.quote_id;
  if not found or v_q.mission_id is null or v_q.offer_id is null then
    perform public.booking_report_unlinked(p_ib_id, 'quote_without_offer',
      jsonb_build_object('state', v_ib.state));
    return jsonb_build_object('ok', false, 'reason', 'quote_without_offer');
  end if;

  if exists (select 1 from public.bookings b where b.offer_id = v_q.offer_id) then
    perform public.booking_report_unlinked(p_ib_id, 'offer_already_booked',
      jsonb_build_object('state', v_ib.state));
    return jsonb_build_object('ok', false, 'reason', 'offer_already_booked');
  end if;

  select vp.user_id into v_vendor_user
    from public.vendor_profiles vp where vp.id = v_ib.vendor_profile_id;
  v_vendor_user := coalesce(v_vendor_user, v_q.vendor_user_id);
  if v_ib.buyer_user_id is null or v_vendor_user is null then
    perform public.booking_report_unlinked(p_ib_id, 'missing_party',
      jsonb_build_object('state', v_ib.state));
    return jsonb_build_object('ok', false, 'reason', 'missing_party');
  end if;

  v_closed_q := exists (
    select 1 from public.inspection_events ev
     where ev.booking_id = v_ib.id and ev.event_type = 'close' and ev.from_state = 'QUOTE_SUBMITTED'
  );
  v_stage := public.booking_stage_for_inspection_state(v_ib.state, v_closed_q);
  if v_stage is null then
    perform public.booking_report_unlinked(p_ib_id, 'unknown_state',
      jsonb_build_object('state', v_ib.state));
    return jsonb_build_object('ok', false, 'reason', 'unknown_state');
  end if;

  v_fee  := v_ib.fee_minor;
  v_job  := case when v_ib.quote ? 'totalMinor' then (v_ib.quote->>'totalMinor')::integer end;
  v_paid := v_ib.fee_paid_at is not null
            or v_stage in ('visit', 'job_price', 'pay_balance', 'service', 'done');
  v_beyond_visit := v_stage in ('job_price', 'pay_balance', 'service', 'done')
                    or (v_stage = 'cancelled' and v_closed_q);

  -- A job price is needed for any stage that comes after it. Do not invent one.
  if v_stage in ('job_price', 'pay_balance', 'service', 'done') and v_job is null then
    perform public.booking_report_unlinked(p_ib_id, 'job_price_missing',
      jsonb_build_object('state', v_ib.state));
    return jsonb_build_object('ok', false, 'reason', 'job_price_missing');
  end if;

  v_credit := case when v_paid then v_fee else 0 end;
  v_submitted := case when v_ib.quote ? 'submittedAt'
                      then (v_ib.quote->>'submittedAt')::timestamptz end;

  v_ts := jsonb_build_object(
    'request_sent',   v_ib.created_at,
    'quotes',         v_ib.created_at,
    'vendor_chosen',  v_ib.created_at,
    'inspection_fee', v_ib.created_at
  );
  if v_stage <> 'inspection_fee' and v_paid then
    v_ts := v_ts || jsonb_build_object('visit', coalesce(v_ib.fee_paid_at, v_ib.updated_at));
  end if;
  if v_beyond_visit then
    v_ts := v_ts || jsonb_build_object('job_price', coalesce(v_submitted, v_ib.updated_at));
  end if;
  -- A time the old data recorded wins; otherwise the stage was entered at the last change.
  v_ts := jsonb_build_object(v_stage, v_ib.updated_at) || v_ts;

  insert into public.bookings (
    mission_id, offer_id, buyer_user_id, vendor_profile_id, vendor_user_id,
    status, total_minor, currency, quote_id,
    quote_type, inspection_policy, stage_plan, current_stage,
    inspection_fee_minor, job_price_minor, credited_fee_minor, balance_minor,
    inspection_booking_id, visit_scheduled_at, stage_timestamps
  ) values (
    v_q.mission_id, v_q.offer_id, v_ib.buyer_user_id, v_ib.vendor_profile_id, v_vendor_user,
    public.booking_status_for_stage(v_stage), coalesce(v_job, 0), v_ib.currency, v_q.id,
    'inspection_first', null, public.compute_stage_plan('inspection_first', false), v_stage,
    v_fee, v_job, v_credit,
    case when v_job is not null then greatest(v_job - v_credit, 0) end,
    v_ib.id, v_ib.scheduled_at, v_ts
  )
  returning id into v_booking_id;

  update public.inspection_bookings set booking_id = v_booking_id where id = v_ib.id;

  -- Timeline: only events the old data proves happened, at the times it recorded.
  -- The trigger already wrote 'vendor_chosen' at now(); put it at the real time.
  update public.booking_events
     set created_at = v_ib.created_at
   where booking_id = v_booking_id and event_key = 'vendor_chosen';

  insert into public.booking_events
    (booking_id, event_key, actor_role, amount_minor, meta, idempotency_key, created_at)
  select v_booking_id, e.key, e.actor, e.amount, e.meta, 'migrate:' || v_ib.id::text || ':' || e.key, e.at
  from (
    values
      ('booking_initialized', 'system', null::integer,
        jsonb_build_object('migrated', true, 'from', 'inspection_booking', 'state', v_ib.state),
        v_ib.created_at + interval '1 millisecond', true),
      ('inspection_fee_paid', 'system', v_fee, '{}'::jsonb,
        coalesce(v_ib.fee_paid_at, v_ib.updated_at), v_paid),
      ('visit_done', 'vendor', null::integer, '{}'::jsonb,
        coalesce(v_submitted, v_ib.updated_at), v_beyond_visit),
      ('job_price_sent', 'vendor', v_job, '{}'::jsonb,
        coalesce(v_submitted, v_ib.updated_at), v_beyond_visit and v_job is not null),
      ('job_price_accepted', 'buyer', greatest(coalesce(v_job, 0) - v_credit, 0), '{}'::jsonb,
        v_ib.updated_at, v_stage in ('pay_balance', 'service', 'done')),
      ('job_price_declined', 'buyer', null::integer, jsonb_build_object('fee_kept', true),
        v_ib.updated_at, v_stage = 'cancelled' and v_closed_q),
      ('booking_cancelled', 'system', null::integer, jsonb_build_object('legacy_state', v_ib.state),
        v_ib.updated_at, v_stage = 'cancelled' and not v_closed_q),
      ('booking_expired', 'system', null::integer, jsonb_build_object('legacy_state', v_ib.state),
        v_ib.updated_at, v_stage = 'expired'),
      ('job_confirmed_done', 'buyer', null::integer, '{}'::jsonb,
        v_ib.updated_at, v_stage = 'done')
  ) as e(key, actor, amount, meta, at, applies)
  where e.applies
  on conflict (booking_id, event_key, idempotency_key) where idempotency_key is not null do nothing;

  return jsonb_build_object('ok', true, 'booking_id', v_booking_id, 'current_stage', v_stage);
end;
$$;

revoke all on function public.booking_link_inspection(uuid) from public, anon, authenticated;
grant execute on function public.booking_link_inspection(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Triggers on inspection_bookings. A mirror must never block a payment or an
--    accept, so any failure is recorded in the report and swallowed.
-- ---------------------------------------------------------------------------
create or replace function public.inspection_bookings_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.quote_id is not null and new.booking_id is null then
    begin
      perform public.booking_link_inspection(new.id);
    exception when others then
      perform public.booking_report_unlinked(new.id, 'link_failed',
        jsonb_build_object('sqlstate', sqlstate));
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists inspection_bookings_link_booking on public.inspection_bookings;
create trigger inspection_bookings_link_booking
after insert on public.inspection_bookings
for each row execute function public.inspection_bookings_after_insert();

create or replace function public.inspection_bookings_after_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b        public.bookings;
  v_stage    text;
  v_closed_q boolean;
  v_job      integer;
  v_paid     boolean;
  v_credit   integer;
  v_event    text;
  v_actor    text;
  v_amount   integer;
  v_idem     text := 'sync:' || new.id::text || ':' || new.state;
begin
  if new.booking_id is null or new.state is not distinct from old.state then
    return new;
  end if;

  begin
    select * into v_b from public.bookings where id = new.booking_id for update;
    if not found or v_b.current_stage in ('done', 'cancelled', 'expired') then
      return new;
    end if;

    v_closed_q := exists (
      select 1 from public.inspection_events ev
       where ev.booking_id = new.id and ev.event_type = 'close' and ev.from_state = 'QUOTE_SUBMITTED'
    ) or (new.state = 'CLOSED' and old.state = 'QUOTE_SUBMITTED');
    v_stage := public.booking_stage_for_inspection_state(new.state, v_closed_q);
    if v_stage is null then
      perform public.booking_report_unlinked(new.id, 'sync_unknown_state',
        jsonb_build_object('state', new.state));
      return new;
    end if;

    v_job := case when new.quote ? 'totalMinor' then (new.quote->>'totalMinor')::integer end;
    v_paid := new.fee_paid_at is not null
              or v_stage in ('visit', 'job_price', 'pay_balance', 'service', 'done');
    v_credit := case when v_paid then v_b.inspection_fee_minor else v_b.credited_fee_minor end;

    update public.bookings
       set credited_fee_minor = v_credit,
           job_price_minor    = coalesce(v_job, job_price_minor),
           balance_minor      = case when coalesce(v_job, job_price_minor) is not null
                                     then greatest(coalesce(v_job, job_price_minor) - v_credit, 0)
                                     else balance_minor end,
           total_minor        = coalesce(v_job, job_price_minor, total_minor),
           visit_scheduled_at = coalesce(new.scheduled_at, visit_scheduled_at)
     where id = v_b.id;

    v_event := case
      when v_stage = 'cancelled' and v_closed_q then 'job_price_declined'
      when v_stage = 'cancelled'                then 'booking_cancelled'
      when v_stage = 'expired'                  then 'booking_expired'
      else case new.state
        when 'SCHEDULED'       then 'visit_scheduled'
        when 'FEE_PAID'        then 'inspection_fee_paid'
        when 'ARRIVED'         then 'vendor_arrived'
        when 'QUOTE_SUBMITTED' then 'job_price_sent'
        when 'QUOTE_APPROVED'  then 'job_price_accepted'
        when 'JOB_PAID'        then 'balance_payment_applied'
        when 'IN_PROGRESS'     then 'job_started'
        else 'job_confirmed_done'
      end
    end;
    v_actor := case new.state
      when 'ARRIVED' then 'vendor' when 'QUOTE_SUBMITTED' then 'vendor' when 'IN_PROGRESS' then 'vendor'
      when 'QUOTE_APPROVED' then 'buyer'
      else 'system'
    end;
    v_amount := case new.state
      when 'FEE_PAID'        then v_b.inspection_fee_minor
      when 'QUOTE_SUBMITTED' then v_job
      when 'QUOTE_APPROVED'  then greatest(coalesce(v_job, v_b.job_price_minor, 0) - v_credit, 0)
      when 'JOB_PAID'        then greatest(coalesce(v_job, v_b.job_price_minor, 0) - v_credit, 0)
      else null
    end;

    if v_stage = v_b.current_stage then
      update public.bookings
         set state_version = state_version + 1, updated_at = timezone('utc', now())
       where id = v_b.id;
      perform public.booking_write_event(v_b.id, v_event, v_actor, v_amount,
        jsonb_build_object('legacy_state', new.state), v_idem);
    else
      if new.state = 'QUOTE_SUBMITTED' then
        perform public.booking_write_event(v_b.id, 'visit_done', 'vendor', null, '{}'::jsonb,
          'sync:' || new.id::text || ':visit_done');
      end if;
      perform public.booking_advance_stage(
        v_b.id, v_stage, v_actor, v_b.state_version, v_event, v_amount,
        jsonb_build_object('legacy_state', new.state)
          || case when v_stage = 'cancelled' and v_closed_q then jsonb_build_object('fee_kept', true) else '{}'::jsonb end,
        v_idem);
    end if;
  exception when others then
    perform public.booking_report_unlinked(new.id, 'sync_failed',
      jsonb_build_object('state', new.state, 'sqlstate', sqlstate));
  end;
  return new;
end;
$$;

drop trigger if exists inspection_bookings_sync_booking on public.inspection_bookings;
create trigger inspection_bookings_sync_booking
after update on public.inspection_bookings
for each row execute function public.inspection_bookings_after_update();

-- ---------------------------------------------------------------------------
-- 5. The old plain 'booking' payment must never charge an inspection-first
--    booking: that is exactly how the fee was treated as the whole price, and
--    a full-price charge would ignore the credited fee. Staged purposes
--    (inspection_fee, inspection_balance) arrive in Prompt 132.
-- ---------------------------------------------------------------------------
create or replace function public.payments_block_plain_booking_purpose()
returns trigger
language plpgsql
as $$
begin
  if new.purpose = 'booking' and new.booking_id is not null and exists (
    select 1 from public.bookings b
     where b.id = new.booking_id and b.quote_type = 'inspection_first'
  ) then
    raise exception 'use_staged_payment' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists payments_block_plain_booking_purpose on public.payments;
create trigger payments_block_plain_booking_purpose
before insert on public.payments
for each row execute function public.payments_block_plain_booking_purpose();

-- ---------------------------------------------------------------------------
-- 6. Checkout: the inspection path first. A re-accepted inspection quote now
--    also reports a booking_id; it must still start the inspection fee payment.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_checkout_quote(
  p_quote_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_accept jsonb;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_pay jsonb;
begin
  v_accept := public.buyer_accept_quote(p_quote_id);
  v_booking_id := (v_accept->>'booking_id')::uuid;
  v_inspection_id := (v_accept->>'inspection_booking_id')::uuid;

  if v_inspection_id is not null then
    v_pay := public.buyer_initiate_inspection_payment(v_inspection_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  if v_booking_id is not null then
    v_pay := public.buyer_initiate_booking_payment(v_booking_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  return v_accept || jsonb_build_object('payment', null);
end;
$$;

revoke all on function public.buyer_checkout_quote(uuid, text) from public, anon;
grant execute on function public.buyer_checkout_quote(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Backfill: every existing inspection booking that has no booking row.
--    The migration result is printed and kept in booking_migration_report.
-- ---------------------------------------------------------------------------
do $$
declare
  v_ib      record;
  v_res     jsonb;
  v_linked  integer := 0;
  v_skipped integer := 0;
begin
  for v_ib in
    select id from public.inspection_bookings where booking_id is null order by created_at
  loop
    begin
      v_res := public.booking_link_inspection(v_ib.id);
    exception when others then
      perform public.booking_report_unlinked(v_ib.id, 'link_failed',
        jsonb_build_object('sqlstate', sqlstate));
      v_res := jsonb_build_object('ok', false);
    end;
    if coalesce((v_res->>'ok')::boolean, false) then
      v_linked := v_linked + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  raise notice 'P130 inspection backfill: % linked to a booking, % could not be inferred (see booking_migration_report).',
    v_linked, v_skipped;
end;
$$;

-- ---------------------------------------------------------------------------
-- One "Payment Due" per booking.
-- buyer_accept_quote wrote 'payment_due' on accept, and the inspection fee
-- initiation wrote it again (once per attempt). The timeline must show it once
-- per booking, so a repeat for the same booking is dropped at the table.
-- ---------------------------------------------------------------------------
create or replace function public.request_events_one_payment_due()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_key text;
begin
  if new.kind is distinct from 'payment_due' then
    return new;
  end if;
  v_key := coalesce(new.data->>'inspectionBookingId', new.data->>'bookingId');
  if v_key is null then
    return new;
  end if;
  if exists (
    select 1 from public.request_events e
     where e.request_id = new.request_id
       and e.kind = 'payment_due'
       and coalesce(e.data->>'inspectionBookingId', e.data->>'bookingId') = v_key
  ) then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists request_events_one_payment_due on public.request_events;
create trigger request_events_one_payment_due
  before insert on public.request_events
  for each row execute function public.request_events_one_payment_due();

-- Existing duplicates: keep the first, drop the rest.
delete from public.request_events e
 using public.request_events k
 where e.kind = 'payment_due' and k.kind = 'payment_due'
   and e.request_id = k.request_id
   and coalesce(e.data->>'inspectionBookingId', e.data->>'bookingId') is not null
   and coalesce(e.data->>'inspectionBookingId', e.data->>'bookingId')
     = coalesce(k.data->>'inspectionBookingId', k.data->>'bookingId')
   and (e.created_at, e.id) > (k.created_at, k.id);
