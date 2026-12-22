-- Migration 140: "Job started" no longer fires when a payment is confirmed.
--
-- Cause: booking_apply_payment (migration 132's body, last written in 20261211000002) recorded a job_started request event with
-- channel 'system' for every service_payment / inspection_balance payment (purposes 'booking' and 'job_balance' map to these), and
-- request_events_buyer_fanout turns every job_started event into the buyer's job_started notice (in-app, push, email, WhatsApp).
-- The vendor's real Start job action (vendor_start_booking, then inspection_apply_event 'start') records the same event with the
-- app channel.
--
-- Changes (only these two functions; nothing else):
--   1. booking_apply_payment: the job_started event is no longer recorded at payment. The request still moves to IN_PROGRESS there,
--      as before, so completing a job keeps working; the booking stage is unchanged ('service' = paid, waiting for Start job).
--   2. request_events_buyer_fanout: a job_started event whose channel is not 'app' starts no notice, whoever writes it.
-- Bookings already in the wrong state are NOT rewritten. tools/diagnostics/job-started/ counts them (statuses and counts only).
-- Down: supabase/rollbacks/20261211000140_job_started_only_on_start_job.down.sql

create or replace function public.booking_apply_payment(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay        public.payments;
  v_ib         public.inspection_bookings;
  v_b          public.bookings;
  v_booking_id uuid;
  v_purpose    text;
  v_change     public.booking_extra_work;
  v_vendor_user uuid;
  v_request_id uuid;
  v_paid       integer;
  v_credit     integer;
begin
  select * into v_pay from public.payments where id = p_payment_id;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  if v_pay.inspection_booking_id is not null then
    select * into v_ib from public.inspection_bookings where id = v_pay.inspection_booking_id for update;
  end if;
  v_booking_id := coalesce(v_pay.booking_id, v_ib.booking_id);
  if v_booking_id is not null then
    select * into v_b from public.bookings where id = v_booking_id for update;
  end if;

  v_purpose := case v_pay.purpose
    when 'booking'     then 'service_payment'
    when 'job_balance' then 'inspection_balance'
    else v_pay.purpose
  end;

  -- The inspection record is kept in step without letting its mirror move the
  -- booking a second time (and write a second timeline line).
  perform set_config('askalert.skip_ib_sync', 'on', true);

  if v_purpose = 'inspection_fee' then
    if v_b.id is not null and v_b.current_stage = 'inspection_fee' then
      perform public.booking_fee_paid_advance(
        v_b.id, v_b.state_version, v_pay.amount_minor, 'fee_paid:' || v_pay.id::text);
    elsif v_b.id is not null and v_b.inspection_skipped and v_b.current_stage in ('pay', 'service') then
      -- A fee paid after the skip was agreed still counts toward the job price.
      v_paid   := public.booking_fee_paid_minor(v_b.id);
      v_credit := least(v_paid, coalesce(v_b.job_price_minor, 0));
      update public.bookings
         set credited_fee_minor = v_credit,
             balance_minor = greatest(coalesce(job_price_minor, 0) - v_credit, 0),
             state_version = state_version + 1, updated_at = timezone('utc', now())
       where id = v_b.id;
      perform public.booking_write_event(v_b.id, 'inspection_fee_credited', 'system', v_credit,
        '{}'::jsonb, 'fee_credit:' || v_pay.id::text);
    end if;
    if v_ib.id is not null then
      update public.inspection_bookings
         set state = case when state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED') then 'FEE_PAID' else state end,
             fee_paid_at = coalesce(fee_paid_at, timezone('utc', now())),
             check_in_code = coalesce(check_in_code, public.generate_check_in_code(id::text)),
             split = coalesce(split, '{}'::jsonb) || coalesce(v_pay.split, '{}'::jsonb),
             updated_at = timezone('utc', now())
       where id = v_ib.id
      returning * into v_ib;
      if v_ib.request_id is not null then
        perform public.request_record_event(
          v_ib.request_id, 'check_in_code', 'system', null,
          jsonb_build_object('inspectionBookingId', v_ib.id, 'checkInCode', v_ib.check_in_code));
      end if;
    end if;

  elsif v_purpose in ('service_payment', 'inspection_balance') then
    if v_b.id is not null and v_b.current_stage in ('pay', 'pay_balance') then
      perform public.booking_payment_applied_advance(
        v_b.id, v_b.state_version, v_purpose, v_pay.amount_minor,
        v_purpose || ':' || v_pay.id::text);
    end if;
    if v_ib.id is not null then
      update public.inspection_bookings
         set state = 'JOB_PAID',
             split = coalesce(split, '{}'::jsonb) || coalesce(v_pay.split, '{}'::jsonb),
             updated_at = timezone('utc', now())
       where id = v_ib.id
         and state not in ('JOB_PAID', 'IN_PROGRESS', 'COMPLETED', 'WARRANTY', 'CLOSED', 'CANCELLED');
    end if;
    if v_b.id is not null then
      update public.vendor_slot_holds
         set status = 'consumed', updated_at = timezone('utc', now())
       where booking_id = v_b.id and status = 'held';
      update public.vendor_slot_holds
         set status = 'consumed', updated_at = timezone('utc', now())
       where inspection_booking_id = v_b.inspection_booking_id
         and v_b.inspection_booking_id is not null and status = 'held';
      select m.request_id into v_request_id
        from public.missions m where m.id = v_b.mission_id;
      if v_request_id is not null then
        begin
          perform public.request_advance_lifecycle(v_request_id, 'IN_PROGRESS');
          -- No job_started event here: that notice says the vendor started the job. Only the vendor's Start job action records it.
        exception when others then
          null; -- the request may already be in progress; never undo a payment for it
        end;
      end if;
    end if;

  elsif v_purpose = 'change_order' then
    select * into v_change
      from public.booking_extra_work
     where id = nullif(v_pay.meta->>'change_id', '')::uuid
     for update;
    if found and v_change.status = 'approved' then
      update public.booking_extra_work
         set status = 'paid', payment_id = v_pay.id
       where id = v_change.id;
      update public.bookings
         set extra_total_minor = extra_total_minor + v_change.amount_minor,
             state_version = state_version + 1, updated_at = timezone('utc', now())
       where id = v_change.booking_id;
      perform public.booking_write_event(v_change.booking_id, 'change_paid', 'system',
        v_change.amount_minor, jsonb_build_object('change_id', v_change.id),
        'change_paid:' || v_pay.id::text);
      select vp.user_id into v_vendor_user
        from public.vendor_profiles vp where vp.id = v_pay.vendor_profile_id;
      if v_vendor_user is not null then
        perform public.notify(v_vendor_user::text, 'vendor', 'booking_change_paid',
          jsonb_build_object('booking_id', v_change.booking_id,
                             'amount', public.format_naira_minor(v_change.amount_minor)),
          null, 'change_paid:' || v_pay.id::text, v_change.booking_id::text, null);
      end if;
    end if;
  end if;

  perform set_config('askalert.skip_ib_sync', 'off', true);

  if v_pay.vendor_profile_id is not null and v_purpose <> 'change_order' then
    select vp.user_id into v_vendor_user
      from public.vendor_profiles vp where vp.id = v_pay.vendor_profile_id;
    if v_vendor_user is not null then
      perform public.notify(
        p_user_id    := v_vendor_user::text,
        p_mode       := 'vendor',
        p_event_key  := 'booking.paid',
        p_params     := jsonb_build_object('amount', public.format_naira_minor(v_pay.amount_minor)),
        p_deep_link  := '/vendor/bookings/',
        p_dedupe_key := 'booking.paid:' || v_pay.id::text
      );
    end if;
  end if;

  return jsonb_build_object('ok', true, 'purpose', v_purpose, 'booking_id', v_booking_id);
exception when others then
  perform set_config('askalert.skip_ib_sync', 'off', true);
  raise;
end;
$$;

create or replace function public.request_events_buyer_fanout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_milestone text;
  v_at timestamptz;
  v_data jsonb := new.data;
begin
  -- A scheduled visit says when it is, in Lagos time, instead of a generic line.
  if new.kind = 'inspection_scheduled' and coalesce(v_data->>'body', '') = '' then
    begin
      v_at := nullif(v_data->>'scheduledAt', '')::timestamptz;
    exception when others then v_at := null;
    end;
    if v_at is not null then
      v_data := v_data || jsonb_build_object(
        'title', 'Visit scheduled',
        'body', 'Visit scheduled for ' || to_char(v_at at time zone 'Africa/Lagos', 'FMDy DD Mon, FMHH12:MI AM') || '.');
    end if;
  end if;
  if new.kind = 'quote_received' then
    perform public.buyer_fanout_vendor_offer(new.request_id, new.data);
  end if;
  -- An update does not start first_quote or quotes_ready again.
  if new.kind = 'quote_received' and new.data->>'updated' = 'true' then
    return new;
  end if;
  -- "Job started" tells the buyer the vendor did something. A system-channel event (a payment, a timer) never did: only the vendor's own
  -- Start job action, recorded on the app channel, may start that notice.
  if new.kind = 'job_started' and new.channel is distinct from 'app' then
    return new;
  end if;
  v_milestone := public.buyer_event_kind_to_milestone(new.kind);
  if v_milestone is null then
    return new;
  end if;
  if new.kind = 'quote_received' then
    if (select count(*) from public.request_events e
         where e.request_id = new.request_id and e.kind = 'quote_received' and e.id <> new.id) > 0 then
      if (select count(*) from public.quotes q
           where q.request_id = new.request_id and q.status in ('sent', 'viewed', 'countered')) >= 2 then
        perform public.buyer_fanout_milestone(new.request_id, 'quotes_ready', new.data, false);
      end if;
    else
      perform public.buyer_fanout_milestone(new.request_id, v_milestone, new.data, false);
    end if;
    -- The vendor_offer notice carries the push and the WhatsApp: do not send the same news twice.
    update public.buyer_update_deliveries d
       set status = 'skipped', reason = 'superseded_vendor_offer', updated_at = timezone('utc', now())
     where d.request_id = new.request_id and d.milestone in ('first_quote', 'quotes_ready')
       and d.channel in ('push', 'whatsapp') and d.status = 'queued'
       and d.created_at >= clock_timestamp() - interval '10 seconds';
    return new;
  end if;
  perform public.buyer_fanout_milestone(new.request_id, v_milestone, v_data, false);
  return new;
end;
$$;
