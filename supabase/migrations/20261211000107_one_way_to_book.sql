-- One way to book, one notice, payment before "confirmed".
--   * The WhatsApp Choose button now runs the same booking function as the app's Book button (buyer_accept_quote_as), so a
--     job quote and an inspection offer end in the same state: quote linked, slot held, check-in code, visit time taken from
--     the offer, booking row and pay step present. The old copy of the accept logic inserted an inspection booking with no
--     quote link, so no booking row was made and the buyer saw a disabled "Already booked" with nothing to pay.
--   * Choosing sends ONE notice (payment_due): "You chose <vendor> for <request>.", the visit for an inspection, and what to
--     pay. The 'booked' event no longer sends booking_confirmed. booking_confirmed is sent when the first payment is verified.
--   * Unpaid after 30 minutes and after 24 hours, a reminder (queue job payment_reminder, handled by process-jobs).
--   * A scheduled visit notice says when ("Visit scheduled for Fri 19 Dec, 10:00 AM").
-- Starts from the latest version of each function: buyer_accept_quote (migration 23), service_buyer_accept_quote_choice
-- and buyer_event_kind_to_milestone (87), request_events_buyer_fanout (100). No payment amount, fee logic, webhook or payout
-- code changes. Down: supabase/rollbacks/20261211000107_one_way_to_book.down.sql

create or replace function public.buyer_accept_quote_as(p_quote_id uuid, p_buyer uuid, p_source text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := p_buyer;
  v_quote public.quotes;
  v_req public.requests;
  v_offer public.offers;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_service text;
  v_slot text;
  v_held_until timestamptz;
  v_code text;
  v_biz text;
  v_rtitle text;
  v_amt text;
  v_visit text;
  v_visit_at timestamptz;
  v_notice text;
  v_due_data jsonb;
begin
  if p_source not in ('app', 'whatsapp') then
    raise exception 'invalid_source' using errcode = '22023';
  end if;
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  select * into v_req from public.requests where id = v_quote.request_id for update;
  if not found or v_req.buyer_user_id <> v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  -- Idempotent: same buyer re-accepting an already-accepted quote returns the booking.
  if v_quote.status = 'accepted' and v_req.buyer_user_id = v_uid then
    select b.id into v_booking_id
      from public.bookings b
     where b.quote_id = v_quote.id
        or (b.mission_id = v_quote.mission_id and b.offer_id = v_quote.offer_id)
     order by b.created_at desc
     limit 1;
    select ib.id into v_inspection_id
      from public.inspection_bookings ib
     where ib.quote_id = v_quote.id
        or (
          ib.request_id = v_quote.request_id
          and ib.vendor_profile_id = v_quote.vendor_profile_id
          and ib.state not in ('CLOSED', 'DECLINED', 'EXPIRED', 'CANCELLED')
        )
     order by ib.created_at desc
     limit 1;
    if v_booking_id is not null or v_inspection_id is not null then
      return jsonb_build_object(
        'quote_id', v_quote.id,
        'offer_id', v_quote.offer_id,
        'booking_id', v_booking_id,
        'inspection_booking_id', v_inspection_id,
        'total_minor', v_quote.amount_minor,
        'currency', v_quote.currency,
        'idempotent', true
      );
    end if;
  end if;

  if exists (select 1 from public.request_vendor_exclusions x
              where x.request_id = v_quote.request_id and x.vendor_profile_id = v_quote.vendor_profile_id) then
    raise exception 'vendor_excluded' using errcode = '22023';
  end if;

  if v_quote.status not in ('sent', 'viewed', 'countered') then
    raise exception 'quote_not_acceptable' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.mission_id = v_quote.mission_id
      and b.status <> 'cancelled'
      and coalesce(b.current_stage, '') not in ('cancelled', 'expired')
  ) then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  if v_req.lifecycle in ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED') then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  if v_quote.offer_id is null then
    raise exception 'offer_missing' using errcode = '22023';
  end if;

  select * into v_offer from public.offers where id = v_quote.offer_id for update;
  if v_offer.status <> 'pending' then
    raise exception 'offer_not_pending' using errcode = '22023';
  end if;

  v_slot := nullif(btrim(coalesce(v_quote.breakdown->>'slotLabel', '')), '');
  v_held_until := timezone('utc', now()) + interval '48 hours';
  v_code := public.generate_check_in_code(v_quote.id::text || ':' || v_quote.request_id::text);

  update public.quotes
     set status = 'accepted', updated_at = timezone('utc', now())
   where id = v_quote.id;

  update public.offers set status = 'accepted' where id = v_offer.id;

  update public.offers
     set status = 'declined'
   where mission_id = v_quote.mission_id
     and id <> v_offer.id
     and status = 'pending';

  if v_quote.kind = 'inspection_offer' then
    select ri.service_slug into v_service
      from public.request_items ri
     where ri.id = coalesce(
       v_quote.request_item_id,
       (select id from public.request_items where request_id = v_quote.request_id order by sort_order limit 1)
     );
    v_service := coalesce(v_service, 'inspection');

    insert into public.inspection_bookings (
      request_id, buyer_user_id, vendor_profile_id, service_slug, state, fee_minor, currency,
      quote, quote_id, check_in_code, scheduled_at
    )
    values (
      v_quote.request_id,
      v_uid,
      v_quote.vendor_profile_id,
      v_service,
      'ACCEPTED',
      v_quote.amount_minor,
      v_quote.currency,
      jsonb_build_object('quote_id', v_quote.id, 'kind', v_quote.kind, 'slotLabel', v_slot),
      v_quote.id,
      v_code,
      null
    )
    returning id into v_inspection_id;

    insert into public.vendor_slot_holds (
      vendor_profile_id, inspection_booking_id, request_id, slot_label, held_until, status
    ) values (
      v_quote.vendor_profile_id,
      v_inspection_id,
      v_quote.request_id,
      coalesce(v_slot, 'Earliest available'),
      v_held_until,
      'held'
    );
  else
    insert into public.bookings (
      mission_id, offer_id, buyer_user_id, vendor_profile_id, vendor_user_id,
      status, total_minor, currency, quote_id, slot_label, slot_held_until
    )
    values (
      v_quote.mission_id,
      v_offer.id,
      v_uid,
      v_quote.vendor_profile_id,
      v_quote.vendor_user_id,
      'awaiting_payment',
      v_quote.amount_minor,
      v_quote.currency,
      v_quote.id,
      v_slot,
      v_held_until
    )
    returning id into v_booking_id;

    insert into public.vendor_slot_holds (
      vendor_profile_id, booking_id, request_id, slot_label, held_until, status
    ) values (
      v_quote.vendor_profile_id,
      v_booking_id,
      v_quote.request_id,
      coalesce(v_slot, 'Earliest available'),
      v_held_until,
      'held'
    );
  end if;

  update public.missions
     set status = 'BOOKED',
         state_entered_at = timezone('utc', now())
   where id = v_quote.mission_id
     and status is distinct from 'BOOKED';

  update public.quotes q
     set status = 'withdrawn', withdrawn_reason = 'another_chosen', updated_at = timezone('utc', now())
   where q.request_id = v_quote.request_id
     and q.id <> v_quote.id
     and q.status in ('sent', 'viewed', 'countered', 'draft');

  update public.offers o
     set status = 'declined'
   where o.mission_id = v_quote.mission_id
     and o.id <> v_offer.id
     and o.status = 'pending';

  insert into public.notifications (user_id, event_type, title, body, url, data)
  select distinct q.vendor_user_id::text,
         'quote_closed',
         'Another quote was chosen',
         'The buyer accepted another vendor for this request. Thanks for quoting.',
         '/vendor/leads/',
         jsonb_build_object('request_id', v_quote.request_id)
    from public.quotes q
   where q.request_id = v_quote.request_id
     and q.id <> v_quote.id
     and q.status = 'withdrawn'
     and q.vendor_user_id is not null;

  perform public.notify_vendor_booking_event(
    v_quote.vendor_user_id,
    'quote_accepted',
    'Your quote was accepted',
    'A buyer accepted your quote. Open bookings to confirm next steps.',
    '/vendor/bookings/',
    jsonb_build_object(
      'quote_id', v_quote.id,
      'request_id', v_quote.request_id,
      'booking_id', v_booking_id,
      'inspection_booking_id', v_inspection_id,
      'slot_label', v_slot,
      'slot_held_until', v_held_until
    )
  );

  perform public.vendor_touch_outreach_metrics(v_quote.vendor_profile_id, 'quote_accepted');
  perform public.request_record_event(
    v_quote.request_id, 'booked', p_source, v_uid,
    jsonb_build_object(
      'quoteId', v_quote.id,
      'offerId', v_offer.id,
      'bookingId', v_booking_id,
      'inspectionBookingId', v_inspection_id
    )
  );
  -- The one message after Choose. A job quote and an inspection offer read the same on every channel.
  select left(public.mask_contact_text(coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''), 'your vendor')), 60)
    into v_biz from public.vendor_profiles vp where vp.id = v_quote.vendor_profile_id;
  v_biz := coalesce(v_biz, 'your vendor');
  v_rtitle := left(coalesce(nullif(btrim(v_req.need_payload->>'title'), ''), 'your request'), 80);
  v_amt := '₦' || regexp_replace(to_char(round(v_quote.amount_minor / 100.0, 2), 'FM999,999,999,990.00'), '\.00$', '');
  if v_inspection_id is not null then
    select ib.scheduled_at into v_visit_at from public.inspection_bookings ib where ib.id = v_inspection_id;
    v_visit := case when v_visit_at is null then null
                    else to_char(v_visit_at at time zone 'Africa/Lagos', 'FMDy DD Mon, FMHH12:MI AM') end;
    v_notice := 'You chose ' || v_biz || ' for ' || v_rtitle || '.'
      || case when v_visit is not null then ' Visit: ' || v_visit || '.' else '' end
      || ' Pay the ' || v_amt || ' inspection fee to confirm the visit. It is credited to the job if you hire this vendor.';
  else
    v_notice := 'You chose ' || v_biz || ' for ' || v_rtitle || '. Pay ' || v_amt || ' in the app to confirm your booking.';
  end if;
  v_due_data := jsonb_build_object(
    'quoteId', v_quote.id,
    'bookingId', v_booking_id,
    'inspectionBookingId', v_inspection_id,
    'title', 'Pay to confirm your booking',
    'body', v_notice,
    'visitAt', v_visit_at
  );
  perform public.request_record_event(v_quote.request_id, 'payment_due', p_source, v_uid, v_due_data);

  -- Reminders if it is still unpaid: 30 minutes and 24 hours. Each stops once paid, skipped or cancelled.
  perform public.enqueue_job(jsonb_build_object(
    'type', 'payment_reminder', 'requestId', v_quote.request_id, 'bookingId', v_booking_id,
    'inspectionBookingId', v_inspection_id, 'which', '30m',
    'runAt', timezone('utc', now()) + interval '30 minutes',
    'idempotencyKey', 'payrem30:' || coalesce(v_booking_id, v_inspection_id)::text));
  perform public.enqueue_job(jsonb_build_object(
    'type', 'payment_reminder', 'requestId', v_quote.request_id, 'bookingId', v_booking_id,
    'inspectionBookingId', v_inspection_id, 'which', '24h',
    'runAt', timezone('utc', now()) + interval '24 hours',
    'idempotencyKey', 'payrem24:' || coalesce(v_booking_id, v_inspection_id)::text));

  return jsonb_build_object(
    'quote_id', v_quote.id,
    'offer_id', v_offer.id,
    'booking_id', v_booking_id,
    'inspection_booking_id', v_inspection_id,
    'total_minor', v_quote.amount_minor,
    'currency', v_quote.currency,
    'slot_label', v_slot,
    'slot_held_until', v_held_until,
    'check_in_code', case when v_inspection_id is not null then v_code else null end
  );
end;
$$;

create or replace function public.buyer_accept_quote(p_quote_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return public.buyer_accept_quote_as(p_quote_id, auth.uid(), 'app');
end;
$$;

revoke all on function public.buyer_accept_quote_as(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.buyer_accept_quote_as(uuid, uuid, text) to service_role;

create or replace function public.service_buyer_accept_quote_choice(
  p_request_id uuid,
  p_choice int,
  p_buyer_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
  v_quote_id uuid;
  v_card_ids jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_choice < 1 or p_choice > 3 then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from p_buyer_user_id then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_card_ids := v_req.buyer_feedback->'quoteCardIds';
  if v_card_ids is not null and jsonb_typeof(v_card_ids) = 'array'
     and jsonb_array_length(v_card_ids) >= p_choice then
    v_quote_id := (v_card_ids ->> (p_choice - 1))::uuid;
  else
    select q.id into v_quote_id
      from public.quotes q
     where q.request_id = p_request_id and q.status in ('sent', 'viewed', 'countered')
     order by q.amount_minor asc, q.created_at asc
     offset (p_choice - 1) limit 1;
  end if;
  if v_quote_id is null then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;
  -- The same function the app's Book button runs, so both end in the same state.
  return public.buyer_accept_quote_as(v_quote_id, p_buyer_user_id, 'whatsapp') || jsonb_build_object('choice', p_choice);
end;
$$;

create or replace function public.buyer_event_kind_to_milestone(p_kind text)
returns text
language sql
immutable
as $$
  select case p_kind
    when 'created' then 'request_received'
    when 'matched' then 'vendors_contacted'
    when 'lead_sent' then 'vendors_contacted'
    when 'quote_received' then 'first_quote'
    when 'shortlist_ready' then 'shortlist_ready'
    when 'shortlist_reminder' then 'shortlist_reminder'
    when 'parked' then 'parked'
    when 'reopened' then 'reopened'
    when 'accepted' then 'deal_agreed'
    -- 'booked' records the choice; the buyer is told once, by payment_due. booking_confirmed is sent after payment.
    when 'booked' then null
    when 'negotiation_update' then 'negotiation_update'
    when 'nothing_yet' then 'nothing_yet'
    when 'inspection_scheduled' then 'inspection_scheduled'
    when 'check_in_code' then 'check_in_code'
    when 'quote_ready_approve' then 'quote_ready_approve'
    when 'job_started' then 'job_started'
    when 'job_completed' then 'job_completed'
    when 'payment_due' then 'payment_due'
    when 'review_request' then 'review_request'
    when 'claim_update' then 'claim_update'
    when 'message_buyer' then 'admin_update'
    else null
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

-- ---------------------------------------------------------------------------
-- Reminders: one notice if the booking is still unpaid after 30 minutes and again after 24 hours.
-- Stops when paid, when the inspection is skipped (the booking leaves the fee stage), or when cancelled.
-- ---------------------------------------------------------------------------
create or replace function public.payment_reminder_run(
  p_request_id uuid, p_booking_id uuid, p_inspection_booking_id uuid, p_which text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
  v_b public.bookings;
  v_bid uuid := p_booking_id;
  v_unpaid boolean;
  v_biz text;
  v_rtitle text;
  v_amt text;
  v_body text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_req from public.requests where id = p_request_id;
  if not found or v_req.buyer_user_id is null or v_req.lifecycle in ('CANCELLED', 'CLOSED', 'COMPLETED') then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'request_closed');
  end if;
  if v_bid is null and p_inspection_booking_id is not null then
    select ib.booking_id into v_bid from public.inspection_bookings ib where ib.id = p_inspection_booking_id;
  end if;
  if v_bid is null then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'no_booking');
  end if;
  select * into v_b from public.bookings b where b.id = v_bid;
  if not found then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'no_booking');
  end if;
  v_unpaid := v_b.status = 'awaiting_payment'
    and case when v_b.quote_type = 'inspection_first'
             then coalesce(v_b.current_stage, '') = 'inspection_fee'
             else coalesce(v_b.current_stage, 'pay') = 'pay' end;
  if not v_unpaid then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'not_unpaid');
  end if;

  select left(public.mask_contact_text(coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''), 'your vendor')), 60)
    into v_biz from public.vendor_profiles vp where vp.id = v_b.vendor_profile_id;
  v_rtitle := left(coalesce(nullif(btrim(v_req.need_payload->>'title'), ''), 'your request'), 80);
  v_amt := '₦' || regexp_replace(to_char(round((case when v_b.quote_type = 'inspection_first' then v_b.inspection_fee_minor else v_b.total_minor end) / 100.0, 2), 'FM999,999,999,990.00'), '\.00$', '');
  v_body := case when v_b.quote_type = 'inspection_first'
    then 'Still to pay: the ' || v_amt || ' inspection fee for ' || coalesce(v_biz, 'your vendor') || ' on ' || v_rtitle || '. Pay it in the app to confirm the visit.'
    else 'Still to pay: ' || v_amt || ' for ' || coalesce(v_biz, 'your vendor') || ' on ' || v_rtitle || '. Pay in the app to confirm your booking.' end;
  perform public.buyer_fanout_milestone(p_request_id, 'payment_due',
    jsonb_build_object('title', 'Reminder: payment due', 'body', v_body, 'bookingId', v_bid, 'reminder', p_which), true);
  return jsonb_build_object('ok', true, 'ran', true, 'which', p_which);
end;
$$;
revoke all on function public.payment_reminder_run(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.payment_reminder_run(uuid, uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- "Booking confirmed" only once the first payment is verified: the booking state machine writes these events when a
-- payment is applied (inspection fee, or the job price). WhatsApp is already told by the booking notice engine for the same
-- events, so the WhatsApp copy of this notice is recorded as skipped.
-- ---------------------------------------------------------------------------
create or replace function public.booking_events_confirm_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b public.bookings;
  v_request uuid;
  v_biz text;
  v_rtitle text;
begin
  if new.event_key not in ('inspection_fee_paid', 'service_payment_applied') then
    return new;
  end if;
  select * into v_b from public.bookings b where b.id = new.booking_id;
  if not found then
    return new;
  end if;
  select m.request_id into v_request from public.missions m where m.id = v_b.mission_id;
  if v_request is null then
    return new;
  end if;
  if exists (select 1 from public.buyer_update_deliveries d
              where d.request_id = v_request and d.milestone = 'booking_confirmed'
                and d.payload->>'bookingId' = new.booking_id::text) then
    return new;
  end if;
  select left(public.mask_contact_text(coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''), 'your vendor')), 60)
    into v_biz from public.vendor_profiles vp where vp.id = v_b.vendor_profile_id;
  select left(coalesce(nullif(btrim(r.need_payload->>'title'), ''), 'your request'), 80)
    into v_rtitle from public.requests r where r.id = v_request;
  begin
    perform public.buyer_fanout_milestone(v_request, 'booking_confirmed',
      jsonb_build_object(
        'title', 'Booking confirmed',
        'body', 'Payment received. ' || coalesce(v_biz, 'Your vendor') || ' is confirmed for ' || coalesce(v_rtitle, 'your request') || '.',
        'bookingId', new.booking_id),
      true);
    update public.buyer_update_deliveries d
       set status = 'skipped', reason = 'sent_by_booking_engine', updated_at = timezone('utc', now())
     where d.request_id = v_request and d.milestone = 'booking_confirmed' and d.channel = 'whatsapp'
       and d.status = 'queued' and d.payload->>'bookingId' = new.booking_id::text;
  exception when others then
    -- A notice must never block the payment that caused it.
    null;
  end;
  return new;
end;
$$;

drop trigger if exists booking_events_confirm_notice on public.booking_events;
create trigger booking_events_confirm_notice
  after insert on public.booking_events
  for each row execute function public.booking_events_confirm_notice();
