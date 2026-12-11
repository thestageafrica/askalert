-- =============================================================================
-- R1: the arrival code returns to the buyer, and is no longer sent to the vendor.
--  * get_booking_plan returns arrival_code to the buyer only.
--  * vendor_list_bookings used to include check_in_code, which let the vendor arrive without
--    the buyer giving it. It now returns null.
-- Down: supabase/rollbacks/20261211000007_arrival_code_buyer_only.down.sql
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

create or replace function public.vendor_list_bookings()
returns jsonb
language plpgsql
stable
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
        )
      ) as item
    from public.bookings b
    join public.missions m on m.id = b.mission_id
    join public.requests r on r.id = m.request_id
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
        )
      ) as item
    from public.inspection_bookings ib
    join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
    left join public.requests r on r.id = ib.request_id
    where vp.user_id = v_uid
  ) s;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;
