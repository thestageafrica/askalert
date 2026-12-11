-- =============================================================================
-- Prompts 131 and 132: get_booking_plan reads the skip agreement, the job price
-- counter, change requests and the open payment; the booking timers read the
-- admin settings and start the refund when no job price arrives.
-- Down: supabase/rollbacks/20261211000003_p131_p132_booking_plan_and_timers.down.sql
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
    'vendor_marked_done_at', v_booking.vendor_marked_done_at,
    'caller_role',           v_caller_role,
    'stages',                v_stages,
    'next_action',           v_next_action,
    'change_requests',       v_changes,
    'timeline',              v_timeline
  );
end;
$$;

revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Timers: same rules as Prompt 130, now reading the admin settings, and a job
-- price that never arrives starts the refund of the fee.
-- ---------------------------------------------------------------------------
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

revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- A refund the provider has not confirmed yet is picked up by the refund-payment
-- function every few minutes (sandbox refunds finish at once).
do $outer$
begin
  perform cron.schedule(
    'askalert-process-refunds',
    '*/5 * * * *',
    $job$
      select pg_net.http_post(
        url     := rtrim(current_setting('app.supabase_url', true), '/') || '/functions/v1/refund-payment',
        headers := jsonb_build_object(
          'content-type', 'application/json',
          'x-askalert-cron-secret', coalesce(current_setting('app.cron_secret', true), '')),
        body    := jsonb_build_object('action', 'process_pending'));
    $job$
  );
exception
  when others then
    raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$outer$;
