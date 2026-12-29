-- Takes back 20261211000505_confirm_job_rule.sql
-- The confirmed times that were filled in stay: they are right, and nothing reads them as wrong.
drop trigger if exists zz_booking_close_confirm_notice on public.bookings;
drop function if exists public.booking_close_confirm_notice();

CREATE OR REPLACE FUNCTION public.get_booking_plan_base(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.buyer_list_requests_base()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
    into v_rows
    from (
      select
        r.created_at,
        jsonb_build_object(
          'id', r.id,
          'request_ref', r.request_ref,
          'category_slug', r.category_slug,
          'area_slug', r.area_slug,
          'need_payload', r.need_payload,
          'budget_min_minor', r.budget_min_minor,
          'budget_max_minor', r.budget_max_minor,
          'currency', r.currency,
          'status', r.status::text,
          'lifecycle', r.lifecycle::text,
          'request_source', r.request_source,
          'mission_id', m.id,
          'mission_status', m.status::text,
          'created_at', r.created_at,
          'updated_at', r.updated_at,
          'offers', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', o.id,
              'vendor_profile_id', o.vendor_profile_id,
              'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
              'verification_tiers', to_jsonb(vp.verification_tiers),
              'amount_minor', o.amount_minor,
              'currency', o.currency,
              'message', coalesce(o.message, ''),
              'status', o.status::text,
              'rank_reason', o.rank_reason,
              'created_at', o.created_at
            ) order by o.created_at)
            from public.offers o
            join public.vendor_profiles vp on vp.id = o.vendor_profile_id
            where o.mission_id = m.id
          ), '[]'::jsonb),
          'quotes', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', q.id,
              'vendor_profile_id', q.vendor_profile_id,
              'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
              'amount_minor', q.amount_minor,
              'currency', q.currency,
              'kind', q.kind,
              'status', q.status,
              'message', coalesce(q.message, ''),
              'created_by_channel', q.created_by_channel,
              'created_at', q.created_at
            ) order by q.created_at)
            from public.quotes q
            join public.vendor_profiles vp on vp.id = q.vendor_profile_id
            where q.request_id = r.id
              and q.status not in ('draft', 'withdrawn')
          ), '[]'::jsonb),
          'booking', (
            select jsonb_build_object(
              'id', b.id,
              'offer_id', b.offer_id,
              'vendor_profile_id', b.vendor_profile_id,
              'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
              'status', b.status::text,
              'total_minor', b.total_minor,
              'currency', b.currency,
              'created_at', b.created_at
            )
            from public.bookings b
            join public.vendor_profiles vp on vp.id = b.vendor_profile_id
            where b.mission_id = m.id
            order by b.created_at desc
            limit 1
          )
        ) as item
      from public.requests r
      left join public.missions m on m.request_id = r.id
      where public.buyer_owns_request(r.id, v_uid)
    ) q;

  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_get_request_base(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_row jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if not public.buyer_owns_request(p_request_id, v_uid) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'id', r.id,
    'request_ref', r.request_ref,
    'category_slug', r.category_slug,
    'area_slug', r.area_slug,
    'need_payload', r.need_payload,
    'budget_min_minor', r.budget_min_minor,
    'budget_max_minor', r.budget_max_minor,
    'currency', r.currency,
    'status', r.status::text,
    'lifecycle', r.lifecycle::text,
    'mission_id', m.id,
    'mission_status', m.status::text,
    'created_at', r.created_at,
    'updated_at', r.updated_at,
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'vendor_profile_id', o.vendor_profile_id,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'verification_tiers', to_jsonb(vp.verification_tiers),
        'amount_minor', o.amount_minor,
        'currency', o.currency,
        'message', coalesce(o.message, ''),
        'status', o.status::text,
        'rank_reason', o.rank_reason,
        'created_at', o.created_at
      ) order by o.created_at)
      from public.offers o
      join public.vendor_profiles vp on vp.id = o.vendor_profile_id
      where o.mission_id = m.id
    ), '[]'::jsonb),
    'quotes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id,
        'offer_id', q.offer_id,
        'vendor_profile_id', q.vendor_profile_id,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'verification_tiers', to_jsonb(vp.verification_tiers),
        'badges', (
          select coalesce(jsonb_agg(t), '[]'::jsonb)
            from unnest(vp.verification_tiers) as t
        ),
        'kind', q.kind,
        'amount_minor', q.amount_minor,
        'currency', q.currency,
        'breakdown', q.breakdown,
        'message', coalesce(q.message, ''),
        'status', q.status,
        'revision', q.revision,
        'valid_until', q.valid_until,
        'created_by_channel', q.created_by_channel,
        'created_at', q.created_at,
        'rating', (
          select round(avg(rv.rating)::numeric, 1)
            from public.reviews rv
           where rv.vendor_profile_id = vp.id and rv.hidden_at is null
        ),
        'rating_count', (
          select count(*)::int
            from public.reviews rv
           where rv.vendor_profile_id = vp.id and rv.hidden_at is null
        ),
        'response_time_minutes', (
          select case
            when q.created_at >= vl.created_at
              then greatest(1, round(extract(epoch from (q.created_at - vl.created_at)) / 60.0)::int)
            else null
          end
          from public.vendor_leads vl
         where vl.request_id = q.request_id
           and vl.vendor_profile_id = q.vendor_profile_id
         order by vl.created_at desc
         limit 1
        ),
        'recommended', false,
        'slot_label', nullif(q.breakdown->>'slotLabel', '')
      ) order by q.created_at)
      from public.quotes q
      join public.vendor_profiles vp on vp.id = q.vendor_profile_id
      where q.request_id = r.id
        and q.status in ('sent', 'viewed', 'countered', 'accepted')
    ), '[]'::jsonb),
    'booking', (
      select jsonb_build_object(
        'id', b.id,
        'offer_id', b.offer_id,
        'quote_id', b.quote_id,
        'vendor_profile_id', b.vendor_profile_id,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'status', b.status::text,
        'total_minor', b.total_minor,
        'currency', b.currency,
        'scheduled_at', b.scheduled_at,
        'started_at', b.started_at,
        'completed_at', b.completed_at,
        'buyer_confirmed_at', b.buyer_confirmed_at,
        'warranty_ends_at', b.warranty_ends_at,
        'slot_label', b.slot_label,
        'has_review', exists (select 1 from public.reviews rv where rv.booking_id = b.id),
        'created_at', b.created_at
      )
      from public.bookings b
      join public.vendor_profiles vp on vp.id = b.vendor_profile_id
      where b.mission_id = m.id
      order by b.created_at desc
      limit 1
    ),
    'inspection_booking', (
      select jsonb_build_object(
        'id', ib.id,
        'quote_id', ib.quote_id,
        'state', ib.state,
        'fee_minor', ib.fee_minor,
        'check_in_code', ib.check_in_code,
        'scheduled_at', ib.scheduled_at,
        'fee_paid_at', ib.fee_paid_at,
        'has_review', exists (select 1 from public.reviews rv where rv.inspection_booking_id = ib.id)
      )
      from public.inspection_bookings ib
      where ib.request_id = r.id
      order by ib.created_at desc
      limit 1
    )
  )
  into v_row
  from public.requests r
  left join public.missions m on m.request_id = r.id
  where r.id = p_request_id;

  if v_row is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_confirm_job_done(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
  v_request_id uuid;
  v_ends timestamptz;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_booking
    from public.bookings
   where id = p_booking_id
     and buyer_user_id = v_uid
   for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.status not in ('paid', 'completed') then
    raise exception 'booking_not_paid' using errcode = '22023';
  end if;

  v_ends := coalesce(v_booking.warranty_ends_at, timezone('utc', now()) + interval '7 days');

  update public.bookings
     set status = 'completed',
         completed_at = coalesce(completed_at, timezone('utc', now())),
         completed_by = coalesce(completed_by, 'buyer'),
         buyer_confirmed_at = timezone('utc', now()),
         warranty_starts_at = coalesce(warranty_starts_at, timezone('utc', now())),
         warranty_ends_at = v_ends,
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  select m.request_id into v_request_id from public.missions m where m.id = v_booking.mission_id;
  if v_request_id is not null then
    perform public.request_advance_lifecycle(v_request_id, 'COMPLETED');
    if v_booking.status = 'paid' then
      perform public.request_record_event(
        v_request_id, 'job_completed', 'app', v_uid,
        jsonb_build_object('bookingId', p_booking_id, 'by', 'buyer')
      );
      perform public.request_record_event(
        v_request_id, 'review_request', 'app', v_uid,
        jsonb_build_object('bookingId', p_booking_id)
      );
    end if;
  end if;

  if v_booking.vendor_user_id is not null then
    perform public.notify_vendor_booking_event(
      v_booking.vendor_user_id,
      'job_confirmed',
      'Buyer confirmed the job',
      'The buyer confirmed this job is done.',
      '/vendor/bookings/',
      jsonb_build_object('booking_id', p_booking_id)
    );
  end if;

  return jsonb_build_object(
    'booking_id', p_booking_id,
    'status', 'completed',
    'warranty_ends_at', v_ends,
    'buyer_confirmed_at', timezone('utc', now())
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.bookings_stamp_completed_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.current_stage = 'done' and new.completed_at is null then
    new.completed_at := timezone('utc', now());
  end if;
  return new;
end;
$function$;


drop function if exists public.booking_can_confirm(uuid);

notify pgrst, 'reload schema';
