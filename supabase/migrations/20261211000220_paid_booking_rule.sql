-- =============================================================================
-- One booking-state rule for a buyer and vendor chat, used by the chat labels, the address card and masking.
--  Open: a booking or visit between this request and vendor that is not cancelled, and is paid and not refunded.
--  Closed again when it is cancelled, declined, expired, missed or refunded in full. A part refund on a booking that
--  goes ahead keeps it open. A completed booking stays open.
-- Messages already stored are not changed.
-- Down: supabase/rollbacks/20261211000220_paid_booking_rule.down.sql
-- =============================================================================

-- The booking or visit that opens contact sharing, or null. Server only.
create or replace function public.conversation_paid_booking(p_conversation_id uuid)
returns uuid
language sql stable security definer set search_path = public as $$
  with c as (
    select c.request_id, c.booking_id,
           (select p.vendor_profile_id from public.conversation_participants p
             where p.conversation_id = c.id and p.role = 'vendor' limit 1) as vendor_id
      from public.conversations c where c.id = p_conversation_id and c.kind = 'buyer_vendor'
  ), visits as (
    select i.id, i.booking_id, i.state from c join public.inspection_bookings i
      on i.request_id = c.request_id and i.vendor_profile_id = c.vendor_id
  ), ib as (
    select * from visits
     where state not in ('CANCELLED', 'DECLINED', 'EXPIRED', 'VENDOR_NO_SHOW', 'BUYER_NO_SHOW')
  ), b as (
    select bk.id, bk.status from public.bookings bk, c
     where bk.status <> 'cancelled'
       and (bk.id = c.booking_id
            or bk.id in (select ib.booking_id from ib)
            or (bk.vendor_profile_id = c.vendor_id
                and bk.quote_id in (select q.id from public.quotes q where q.request_id = c.request_id)))
  ), pay as (
    select p.status, p.booking_id, p.inspection_booking_id, p.paid_at from public.payments p
     where p.purpose <> 'plan'
       and (p.booking_id is null or p.booking_id in (select b.id from b))
       and (p.booking_id in (select b.id from b) or p.inspection_booking_id in (select ib.id from ib))
  )
  select key from (
    select coalesce(pay.booking_id, pay.inspection_booking_id) as key, 1 as rank from pay
     where pay.status in ('paid', 'partially_refunded')
    union all
    -- A booking marked paid without a payment row, unless its money went back.
    select b.id, 2 from b
     where b.status in ('paid', 'completed')
       and not exists (select 1 from pay where pay.booking_id = b.id and pay.status = 'refunded')
  ) found
  order by rank limit 1;
$$;
revoke all on function public.conversation_paid_booking(uuid) from public, anon, authenticated;
grant execute on function public.conversation_paid_booking(uuid) to service_role;

create or replace function public.conversation_address_unlocked(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.conversation_paid_booking(p_conversation_id) is not null;
$$;
revoke all on function public.conversation_address_unlocked(uuid) from public, anon, authenticated;
grant execute on function public.conversation_address_unlocked(uuid) to service_role;

-- For the chat header. Only the people in the chat may ask.
create or replace function public.conversation_contact_sharing(p_conversation_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.conversation_user_has_seat(p_conversation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object('open', public.conversation_address_unlocked(p_conversation_id));
end;
$$;
revoke all on function public.conversation_contact_sharing(uuid) from public, anon;
grant execute on function public.conversation_contact_sharing(uuid) to authenticated;

create or replace function public.post_visit_address_card()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request uuid;
  v_vendor uuid;
  v_when timestamptz;
  v_conv uuid;
  v_key text;
  v_address text;
begin
  if new.status <> 'paid' or new.purpose = 'plan' or (tg_op = 'UPDATE' and old.status = 'paid') then
    return new;
  end if;
  begin
    select i.request_id, i.vendor_profile_id, i.scheduled_at into v_request, v_vendor, v_when
      from public.inspection_bookings i
     where i.id = new.inspection_booking_id or (new.booking_id is not null and i.booking_id = new.booking_id)
     order by (i.id = new.inspection_booking_id) desc nulls last limit 1;
    if new.booking_id is not null then
      select coalesce(v_request, q.request_id), coalesce(v_vendor, b.vendor_profile_id), coalesce(b.scheduled_at, v_when)
        into v_request, v_vendor, v_when
        from public.bookings b left join public.quotes q on q.id = b.quote_id
       where b.id = new.booking_id;
    end if;
    select c.id into v_conv
      from public.conversations c
      join public.conversation_participants p on p.conversation_id = c.id and p.role = 'vendor' and p.vendor_profile_id = v_vendor
     where c.kind = 'buyer_vendor' and c.request_id = v_request
     limit 1;
    -- The one booking-state rule: no card for a visit or booking that is cancelled or refunded.
    if v_conv is null or not public.conversation_address_unlocked(v_conv) then
      return new;
    end if;
    v_key := coalesce(new.booking_id, new.inspection_booking_id)::text;
    perform pg_advisory_xact_lock(hashtextextended('address_card:' || v_conv::text, 0));
    if exists (select 1 from public.messages m where m.conversation_id = v_conv and m.flags->>'address_card' = v_key) then
      return new;
    end if;
    select public.mask_contact_text(nullif(btrim(coalesce(r.need_payload->'structured'->>'venueText', r.need_payload->>'venueText')), ''))
      into v_address from public.requests r where r.id = v_request;
    insert into public.messages (conversation_id, sender_role, channel, direction, kind, body, status, flags)
    values (v_conv, 'system', 'app', 'out', 'system',
            'Visit booked' || E'\n' ||
            'When: ' || coalesce(to_char(timezone('Africa/Lagos', v_when), 'Dy FMDD Mon YYYY, FMHH12:MI AM'), 'to be agreed') || E'\n' ||
            'Address: ' || coalesce(v_address, 'not given yet, you can now type it here'),
            'sent', jsonb_build_object('hub_channel', 'in_app', 'system', 'address_card', 'address_card', v_key));
    update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;
  exception when others then
    raise warning 'address_card_failed %', sqlstate;
  end;
  return new;
end;
$$;
revoke all on function public.post_visit_address_card() from public, anon, authenticated;
