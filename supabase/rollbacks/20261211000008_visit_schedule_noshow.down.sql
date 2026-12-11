-- Restores the previous functions and removes the R2 objects.

drop trigger if exists quotes_require_visit_time_trg on public.quotes;
drop trigger if exists inspection_booking_take_offer_time_trg on public.inspection_bookings;
drop function if exists public.quotes_require_visit_time();
drop function if exists public.inspection_booking_take_offer_time();
drop function if exists public.admin_review_noshow(uuid, text, text);
drop function if exists public.booking_resolve_noshow(uuid);
drop function if exists public.booking_cancel_visit(uuid, integer, text);
drop function if exists public.booking_refund_fee(uuid, text, text, boolean);
drop function if exists public.booking_add_vendor_strike(uuid, text);
drop function if exists public.booking_vendor_arrive(uuid, text);
drop function if exists public.booking_buyer_ready(uuid);
drop function if exists public.booking_withdraw_visit_change(uuid);
drop function if exists public.booking_respond_visit_change(uuid, boolean);
drop function if exists public.booking_propose_visit_change(uuid, timestamptz, text);
drop function if exists public.booking_set_visit_time(uuid, timestamptz, text);
drop function if exists public.booking_visit_time_check(timestamptz, integer);
drop function if exists public.booking_visit_notify(uuid, text, text, text);
drop function if exists public.booking_set_visit_time_internal(uuid, timestamptz);
drop table if exists public.vendor_strikes;
drop table if exists public.booking_visit_changes;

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
    when 'vendor_cancelled'   then v_left
    when 'no_job_price'       then v_left
    when 'wrong_person'       then v_left
    -- The buyer cancelled early: everything but the processing fee.
    when 'buyer_cancel_early' then greatest(v_left - coalesce(p_pay.processor_fee_minor, 0), 0)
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
    'buyer_cancel_early', 'buyer_cancel_late', 'admin_goodwill', 'dispute_resolution'
  ) then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  -- Signed-in callers must be admins; the system (service role, no user) runs the timers.
  if v_uid is not null then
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
        'visit_rem_24h:' || v_booking.id::text);
    end if;
    if (v_booking.visit_scheduled_at - interval '2 hours') <= v_now
       and (v_booking.visit_scheduled_at - interval '100 minutes') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'visit_reminder_2h', 'system', null, '{}',
        'visit_rem_2h:' || v_booking.id::text);
    end if;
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
        when 'buyer' then jsonb_build_object(
          'key', 'waiting_for_visit', 'visit_at', v_booking.visit_scheduled_at,
          'secondary', case when v_can_skip
            then jsonb_build_array(jsonb_build_object('key', 'reschedule'),
                                   jsonb_build_object('key', 'skip_inspection'))
            else jsonb_build_array(jsonb_build_object('key', 'reschedule')) end)
        when 'vendor' then jsonb_build_object(
          'key', 'vendor_confirm_visit',
          'secondary', case when v_can_skip
            then jsonb_build_array(jsonb_build_object('key', 'mark_visit_done'),
                                   jsonb_build_object('key', 'no_inspection_needed'))
            else jsonb_build_array(jsonb_build_object('key', 'mark_visit_done')) end)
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

alter table public.bookings
  drop column if exists visit_change_count, drop column if exists arrived_at, drop column if exists arrival_proof,
  drop column if exists arrival_attempts, drop column if exists buyer_ready_at, drop column if exists noshow_outcome,
  drop column if exists noshow_decided_at, drop column if exists noshow_review_until, drop column if exists noshow_review_note;
alter table public.booking_policy_settings
  drop column if exists checkin_grace_minutes, drop column if exists checkin_opens_minutes, drop column if exists reschedule_limit,
  drop column if exists reschedule_cutoff_hours, drop column if exists visit_max_days_ahead, drop column if exists vendor_strike_limit,
  drop column if exists noshow_review_days, drop column if exists arrival_code_tries, drop column if exists late_cancel_refund_pct,
  drop column if exists require_arrival_before_visit_done, drop column if exists require_visit_time_on_offer;
