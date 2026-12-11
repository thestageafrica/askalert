-- Down for 20261211000003: restore the Prompt 130 plan and timers.
select cron.unschedule('askalert-process-refunds') where exists (select 1 from cron.job where jobname = 'askalert-process-refunds');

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
