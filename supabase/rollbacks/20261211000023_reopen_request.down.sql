-- Rollback of 20261211000023_reopen_request.sql
drop function if exists public.booking_closure_summary(uuid);
alter function public.booking_closure_summary_4a(uuid) rename to booking_closure_summary;
grant execute on function public.booking_closure_summary(uuid) to authenticated;
drop function if exists public.buyer_include_vendor_again(uuid, uuid);
drop function if exists public.request_force_lifecycle(uuid, public.request_lifecycle);
drop function if exists public.buyer_request_more_vendors(uuid);
drop function if exists public.buyer_reopen_after_close(uuid, boolean);

create or replace function public.buyer_accept_quote(p_quote_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_quote public.quotes;
  v_req public.requests;
  v_offer public.offers;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_service text;
  v_slot text;
  v_held_until timestamptz;
  v_code text;
begin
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

  if v_quote.status not in ('sent', 'viewed', 'countered') then
    raise exception 'quote_not_acceptable' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.mission_id = v_quote.mission_id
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
     set status = 'withdrawn', updated_at = timezone('utc', now())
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
    v_quote.request_id, 'booked', 'app', v_uid,
    jsonb_build_object(
      'quoteId', v_quote.id,
      'offerId', v_offer.id,
      'bookingId', v_booking_id,
      'inspectionBookingId', v_inspection_id
    )
  );
  perform public.request_record_event(
    v_quote.request_id, 'payment_due', 'app', v_uid,
    jsonb_build_object(
      'quoteId', v_quote.id,
      'bookingId', v_booking_id,
      'inspectionBookingId', v_inspection_id
    )
  );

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

delete from public.notification_templates where event_key in ('quote_reopened', 'lead_reopened');
drop table if exists public.request_vendor_exclusions;
alter table public.quotes drop column if exists withdrawn_reason;
