-- Down for 20261211000001: remove Prompt 131 and restore earlier functions.
drop function if exists public.vendor_start_change_work(uuid);
drop function if exists public.vendor_cancel_change_request(uuid);
drop function if exists public.admin_decide_change_request(uuid, boolean, text);
drop function if exists public.buyer_respond_change_request(uuid, boolean);
drop function if exists public.vendor_request_change(uuid, integer, text, text);
drop table if exists public.booking_extra_work;
drop function if exists public.booking_vendor_respond_job_counter(uuid, integer, boolean);
drop function if exists public.booking_buyer_counter_job_price(uuid, integer, integer);
drop function if exists public.admin_override_skip_inspection(uuid, text);
drop function if exists public.buyer_decline_fixed_price(uuid);
drop function if exists public.buyer_accept_fixed_price(uuid);
drop function if exists public.vendor_send_fixed_price(uuid, integer, jsonb);
drop function if exists public.respond_skip_inspection(uuid, boolean);
drop function if exists public.request_skip_inspection(uuid, text);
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
drop function if exists public.booking_effective_policy(public.bookings);
drop function if exists public.booking_other_party(public.bookings, text);
drop function if exists public.booking_caller_role(public.bookings);
alter table public.bookings
  drop column if exists skip_status, drop column if exists skip_requested_by,
  drop column if exists skip_requested_at, drop column if exists skip_price_minor,
  drop column if exists skip_inclusions, drop column if exists skip_override_reason,
  drop column if exists skip_override_by, drop column if exists job_inclusions,
  drop column if exists job_counter_minor, drop column if exists job_counter_status,
  drop column if exists job_counter_round;
drop function if exists public.booking_fee_paid_minor(uuid);
drop trigger if exists bookings_policy_snapshot on public.bookings;
drop function if exists public.bookings_policy_snapshot();
drop function if exists public.get_quote_card(uuid);
drop function if exists public.quote_card(public.quotes);
drop trigger if exists quotes_validate_type on public.quotes;
drop function if exists public.quotes_validate_type();
drop function if exists public.quote_service_slug(uuid, uuid);
alter table public.quotes
  drop column if exists quote_type, drop column if exists includes_materials,
  drop column if exists includes_transport, drop column if exists earliest_availability,
  drop column if exists conditions;
drop function if exists public.admin_set_inspection_policy(text, text, text, integer, integer, integer, jsonb);
drop function if exists public.catalog_inspection_rules(text, text);
alter table public.catalog_service_rules drop constraint if exists catalog_service_rules_fee_limits_check;
alter table public.catalog_service_rules
  drop column if exists inspection_policy, drop column if exists inspection_fee_min_minor,
  drop column if exists inspection_fee_max_minor, drop column if exists inspection_fee_default_minor,
  drop column if exists visit_rules;
drop function if exists public.get_booking_refund_rules();
drop function if exists public.admin_update_booking_policy(jsonb, text);
drop function if exists public.get_booking_policy_settings();
drop table if exists public.booking_policy_settings;
delete from public.notification_templates where event_key in (
  'booking_skip_requested','booking_skip_declined','booking_skip_agreed','booking_skip_price_ready',
  'booking_skip_completed','booking_job_counter_proposed','booking_job_counter_accepted',
  'booking_job_counter_declined','booking_change_requested','booking_change_approved',
  'booking_change_declined','booking_change_in_review');
drop function if exists public.format_naira_minor(integer);
