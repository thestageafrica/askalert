-- =============================================================================
-- Phase 4b: after a booking closes, the buyer can find another vendor on the same request.
--  * request_vendor_exclusions: the vendor of the closed booking is left out of this request. It is kept
--    on the server, so no screen can skip it. The buyer can bring the vendor back with
--    buyer_include_vendor_again.
--  * quotes.withdrawn_reason: tells apart a quote that was set aside only because the buyer chose someone
--    else ('another_chosen') from one the vendor took back. Only the first kind comes back.
--  * buyer_reopen_after_close: sets the vendor aside, brings back other vendors' quotes that are still valid
--    (and their offers) before anyone is contacted again, and only starts a new search when none is left.
--    The buyer's budget ceiling is not touched: vendors only ever see the request payload, as before.
--    The inspection fee paid to the first vendor never moves; a new booking is a new invoice.
--  * buyer_request_more_vendors: asks vendors who were not contacted yet, never an excluded one.
--  * buyer_accept_quote: no longer stops at "already booked" for a closed booking, refuses an excluded
--    vendor, and marks the quotes it sets aside.
--  * booking_closure_summary: tells the buyer what they can do next.
-- Down: supabase/rollbacks/20261211000023_reopen_request.down.sql
-- =============================================================================

alter table public.quotes add column if not exists withdrawn_reason text
  check (withdrawn_reason is null or withdrawn_reason in ('another_chosen', 'booking_closed'));

-- Quotes set aside by an accept have the same timestamp as the accepted quote (one transaction).
update public.quotes q
   set withdrawn_reason = 'another_chosen'
  from public.quotes a
 where a.request_id = q.request_id and a.status = 'accepted' and a.id <> q.id
   and q.status = 'withdrawn' and q.updated_at = a.updated_at and q.withdrawn_reason is null;

create table if not exists public.request_vendor_exclusions (
  request_id        uuid not null references public.requests (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  reason            text not null default 'booking_closed',
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default timezone('utc', now()),
  primary key (request_id, vendor_profile_id)
);
alter table public.request_vendor_exclusions enable row level security;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('quote_reopened', null, 'Your quote is open again',
   'The earlier booking was closed and the buyer is choosing again. Your quote is open for them to accept.',
   '/vendor/leads/', '["in_app","push"]'::jsonb, null),
  ('lead_reopened', null, 'A buyer asked you to quote again',
   'The buyer would like a new quote from you on this request. Open the lead to send one.',
   '/vendor/leads/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- Accept: closed bookings do not block a new choice, an excluded vendor is refused ---------------------------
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

-- Move a request's lifecycle to a target through the allowed steps (a mission can be BOOKED while the request
-- never got there, so the starting point is read, not assumed).
create or replace function public.request_force_lifecycle(p_request_id uuid, p_target public.request_lifecycle)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.request_lifecycle;
begin
  select lifecycle into v_cur from public.requests where id = p_request_id for update;
  if v_cur is null or v_cur = p_target then return; end if;
  if not exists (select 1 from public.request_lifecycle_transitions t where t.from_state = v_cur and t.to_state = p_target) then
    update public.requests set lifecycle = 'NEEDS_ADMIN' where id = p_request_id;
  end if;
  update public.requests set lifecycle = p_target where id = p_request_id;
end;
$$;
revoke all on function public.request_force_lifecycle(uuid, public.request_lifecycle) from public, anon, authenticated;
grant execute on function public.request_force_lifecycle(uuid, public.request_lifecycle) to service_role;

-- Reopen ----------------------------------------------------------------------------------------------------------
create or replace function public.buyer_reopen_after_close(p_booking_id uuid, p_same_vendor boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  b          public.bookings;
  v_info     jsonb;
  v_m        public.missions;
  v_req      public.requests;
  q          record;
  v_restored integer := 0;
  v_old      integer := 0;
  v_search   jsonb := null;
  v_state    text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_info := public.booking_close_info(p_booking_id);
  if not coalesce((v_info->>'closed')::boolean, false) then
    raise exception 'not_closed' using errcode = '22023';
  end if;
  if p_same_vendor and (v_info->>'side') = 'vendor' then
    raise exception 'vendor_cancelled' using errcode = '22023';
  end if;

  select * into v_m from public.missions where id = b.mission_id for update;
  select * into v_req from public.requests where id = v_m.request_id for update;
  if v_req.lifecycle in ('CANCELLED', 'CLOSED', 'EXPIRED', 'COMPLETED', 'IN_PROGRESS') or v_m.status in ('EXPIRED', 'CANCELLED') then
    raise exception 'not_reopenable' using errcode = '22023';
  end if;
  if v_m.status is distinct from 'BOOKED' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'request_id', v_req.id, 'state', 'already_open');
  end if;
  if exists (select 1 from public.bookings o
              where o.mission_id = b.mission_id and o.id <> b.id
                and o.status <> 'cancelled' and coalesce(o.current_stage, '') not in ('cancelled', 'expired')) then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  -- 1. The first vendor: set aside (or kept, when the buyer wants the same vendor again).
  if not p_same_vendor then
    insert into public.request_vendor_exclusions (request_id, vendor_profile_id, reason, created_by)
    values (v_req.id, b.vendor_profile_id, 'booking_closed', v_uid)
    on conflict do nothing;
    update public.vendor_leads set status = 'withdrawn', updated_at = timezone('utc', now())
     where request_id = v_req.id and vendor_profile_id = b.vendor_profile_id
       and status in ('sent', 'viewed', 'quoted');
    update public.request_matches set status = 'declined', updated_at = timezone('utc', now())
     where request_id = v_req.id and vendor_profile_id = b.vendor_profile_id
       and status in ('selected', 'contacted', 'nudged', 'responded');
  end if;
  for q in
    select id, offer_id, valid_until, vendor_user_id from public.quotes
     where request_id = v_req.id and vendor_profile_id = b.vendor_profile_id and status = 'accepted'
  loop
    -- A booking belongs to one offer, so the same vendor is asked for a new quote on the same lead.
    update public.quotes set status = 'withdrawn', withdrawn_reason = 'booking_closed',
           updated_at = timezone('utc', now()) where id = q.id;
    update public.offers set status = 'declined' where id = q.offer_id and status = 'accepted';
    if p_same_vendor then
      update public.vendor_leads set status = 'viewed', updated_at = timezone('utc', now())
       where request_id = v_req.id and vendor_profile_id = b.vendor_profile_id and status in ('quoted', 'withdrawn');
      perform public.notify(q.vendor_user_id::text, 'vendor', 'lead_reopened',
        jsonb_build_object('request_id', v_req.id), null, 'lead_reopened:' || v_req.id::text || ':' || b.id::text, v_req.id::text, null);
    end if;
  end loop;

  -- 2. Other vendors' quotes that were only set aside, and are still valid, come back first.
  for q in
    select id, offer_id, vendor_user_id from public.quotes
     where request_id = v_req.id and status = 'withdrawn' and withdrawn_reason = 'another_chosen'
       and (valid_until is null or valid_until > timezone('utc', now()) + interval '1 hour')
       and offer_id is not null
       and not exists (select 1 from public.request_vendor_exclusions x
                        where x.request_id = v_req.id and x.vendor_profile_id = quotes.vendor_profile_id)
  loop
    begin
      update public.quotes set status = 'sent', withdrawn_reason = null, updated_at = timezone('utc', now()) where id = q.id;
      update public.offers set status = 'pending' where id = q.offer_id and status = 'declined';
      v_restored := v_restored + 1;
      perform public.notify(q.vendor_user_id::text, 'vendor', 'quote_reopened',
        jsonb_build_object('request_id', v_req.id), null, 'quote_reopened:' || q.id::text || ':' || b.id::text, v_req.id::text, null);
    exception when unique_violation then
      null; -- the vendor already sent a newer quote on that lead; leave the old one set aside
    end;
  end loop;
  select count(*)::integer into v_old
    from public.quotes where request_id = v_req.id and status = 'withdrawn' and withdrawn_reason = 'another_chosen';

  -- 3. The request goes back to the buyer. With nothing to choose from, a new search starts.
  if v_restored > 0 or p_same_vendor then
    perform public.request_force_lifecycle(v_req.id, 'AWAITING_BUYER');
    update public.missions
       set status = 'AWAITING_USER', state_entered_at = timezone('utc', now()),
           expires_at = greatest(coalesce(expires_at, timezone('utc', now())), timezone('utc', now()) + interval '48 hours')
     where id = v_m.id;
    v_state := case when v_restored > 0 then 'quotes_back' else 'waiting_vendor' end;
  else
    perform public.request_force_lifecycle(v_req.id, 'MATCHING');
    update public.missions
       set status = 'SEARCHING', state_entered_at = timezone('utc', now()),
           expires_at = greatest(coalesce(expires_at, timezone('utc', now())), timezone('utc', now()) + interval '48 hours')
     where id = v_m.id;
    v_search := public.request_run_matching(v_req.id);
    perform public.request_outreach_wave(v_req.id, 1);
    v_state := 'searching';
  end if;

  perform public.request_record_event(v_req.id, 'state_changed', 'app', v_uid,
    jsonb_build_object('reason', 'booking_closed', 'booking_id', b.id, 'restored', v_restored, 'same_vendor', p_same_vendor));
  return jsonb_build_object('ok', true, 'request_id', v_req.id, 'state', v_state,
    'restored', v_restored, 'set_aside', v_old, 'same_vendor', p_same_vendor);
end;
$$;
revoke all on function public.buyer_reopen_after_close(uuid, boolean) from public, anon;
grant execute on function public.buyer_reopen_after_close(uuid, boolean) to authenticated;

-- Ask vendors who were not contacted yet ---------------------------------------------------------------------------
create or replace function public.buyer_request_more_vendors(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests;
  v_res jsonb;
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_req.lifecycle in ('CANCELLED', 'CLOSED', 'EXPIRED', 'COMPLETED', 'BOOKED', 'IN_PROGRESS')
     or exists (select 1 from public.missions mm where mm.request_id = p_request_id and mm.status in ('BOOKED', 'EXPIRED', 'CANCELLED')) then
    raise exception 'not_reopenable' using errcode = '22023';
  end if;
  -- Excluded vendors are marked so the matching run skips them.
  update public.request_matches rm set status = 'declined', updated_at = timezone('utc', now())
   where rm.request_id = p_request_id and rm.status = 'selected'
     and exists (select 1 from public.request_vendor_exclusions x
                  where x.request_id = p_request_id and x.vendor_profile_id = rm.vendor_profile_id);
  v_res := public.request_run_matching(p_request_id);
  -- The run may have picked an excluded vendor that had no row yet; drop those before anyone is contacted.
  delete from public.request_matches rm
   where rm.request_id = p_request_id and rm.status = 'selected'
     and exists (select 1 from public.request_vendor_exclusions x
                  where x.request_id = p_request_id and x.vendor_profile_id = rm.vendor_profile_id);
  perform public.request_outreach_wave(p_request_id, 1);
  perform public.request_record_event(p_request_id, 'widened', 'app', v_uid, jsonb_build_object('reason', 'buyer_asked_more'));
  return jsonb_build_object('ok', true, 'matched', coalesce((v_res->>'matched')::integer, 0));
end;
$$;
revoke all on function public.buyer_request_more_vendors(uuid) from public, anon;
grant execute on function public.buyer_request_more_vendors(uuid) to authenticated;

-- Bring the vendor back --------------------------------------------------------------------------------------------
create or replace function public.buyer_include_vendor_again(p_request_id uuid, p_vendor_profile_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests;
  v_user uuid;
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_req.lifecycle in ('CANCELLED', 'CLOSED', 'EXPIRED', 'COMPLETED', 'BOOKED', 'IN_PROGRESS')
     or exists (select 1 from public.missions mm where mm.request_id = p_request_id and mm.status in ('BOOKED', 'EXPIRED', 'CANCELLED')) then
    raise exception 'not_reopenable' using errcode = '22023';
  end if;
  delete from public.request_vendor_exclusions where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id;
  if not found then return jsonb_build_object('ok', true, 'idempotent', true); end if;
  update public.vendor_leads set status = 'viewed', updated_at = timezone('utc', now())
   where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id and status = 'withdrawn';
  select vp.user_id into v_user from public.vendor_profiles vp where vp.id = p_vendor_profile_id;
  if v_user is not null then
    perform public.notify(v_user::text, 'vendor', 'lead_reopened',
      jsonb_build_object('request_id', p_request_id), null,
      'lead_reopened:' || p_request_id::text || ':' || p_vendor_profile_id::text || ':again', p_request_id::text, null);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.buyer_include_vendor_again(uuid, uuid) from public, anon;
grant execute on function public.buyer_include_vendor_again(uuid, uuid) to authenticated;

-- What the buyer can do next, added to the closed-booking answer ---------------------------------------------------
alter function public.booking_closure_summary(uuid) rename to booking_closure_summary_4a;
revoke all on function public.booking_closure_summary_4a(uuid) from public, anon, authenticated;
grant execute on function public.booking_closure_summary_4a(uuid) to service_role;

create or replace function public.booking_closure_summary(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out   jsonb := public.booking_closure_summary_4a(p_booking_id);
  b       public.bookings;
  v_req   public.requests;
  v_info  jsonb;
  v_open  boolean;
begin
  if coalesce((v_out->>'closed')::boolean, false) is false or v_out->>'role' <> 'buyer' then
    return v_out;
  end if;
  select * into b from public.bookings where id = p_booking_id;
  select r.* into v_req from public.requests r join public.missions m on m.request_id = r.id where m.id = b.mission_id;
  v_info := public.booking_close_info(p_booking_id);
  v_open := exists (select 1 from public.missions mm where mm.id = b.mission_id and mm.status = 'BOOKED')
    and v_req.lifecycle not in ('CANCELLED', 'CLOSED', 'EXPIRED', 'COMPLETED', 'IN_PROGRESS')
    and not exists (select 1 from public.bookings o
                     where o.mission_id = b.mission_id and o.id <> b.id
                       and o.status <> 'cancelled' and coalesce(o.current_stage, '') not in ('cancelled', 'expired'));
  return v_out || jsonb_build_object('reopen', jsonb_build_object(
    'request_id', v_req.id,
    'available', v_open,
    'reopened', v_req.lifecycle not in ('CANCELLED', 'CLOSED', 'EXPIRED', 'COMPLETED', 'IN_PROGRESS')
                and exists (select 1 from public.missions mm where mm.id = b.mission_id and mm.status not in ('BOOKED', 'EXPIRED', 'CANCELLED')),
    'same_vendor_ok', v_open and (v_info->>'side') <> 'vendor',
    'left_out', coalesce((
      select jsonb_agg(jsonb_build_object('vendor_profile_id', x.vendor_profile_id, 'name', vp.business_name))
        from public.request_vendor_exclusions x join public.vendor_profiles vp on vp.id = x.vendor_profile_id
       where x.request_id = v_req.id), '[]'::jsonb)));
end;
$$;
revoke all on function public.booking_closure_summary(uuid) from public, anon;
grant execute on function public.booking_closure_summary(uuid) to authenticated;
