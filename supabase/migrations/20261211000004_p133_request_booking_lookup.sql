-- Prompt 133: one lookup the screens use to find the booking behind a request.
-- The page reads everything else from get_booking_plan; this only answers
-- "which booking is this request's current one?" for the signed-in buyer or vendor.

create or replace function public.get_request_booking_id(p_request_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select b.id into v_id
    from public.bookings b
    join public.missions m on m.id = b.mission_id
   where m.request_id = p_request_id
     and (b.buyer_user_id = v_uid or b.vendor_user_id = v_uid or public.is_admin())
   order by (b.current_stage in ('cancelled', 'expired')) asc, b.created_at desc
   limit 1;

  if v_id is null then
    select ib.booking_id into v_id
      from public.inspection_bookings ib
     where ib.request_id = p_request_id
       and ib.booking_id is not null
       and (ib.buyer_user_id = v_uid or public.is_admin()
            or exists (select 1 from public.vendor_profiles vp
                        where vp.id = ib.vendor_profile_id and vp.user_id = v_uid))
     order by ib.created_at desc
     limit 1;
  end if;

  return v_id;
end;
$$;

revoke all on function public.get_request_booking_id(uuid) from public, anon;
grant execute on function public.get_request_booking_id(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The vendor's job card: buyer first name, area, date, the address only after
-- money has been paid, and what the vendor receives for the current stage.
-- Phone numbers are never returned (contact goes through the relay).
-- ---------------------------------------------------------------------------
create or replace function public.get_booking_vendor_card(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_b         public.bookings;
  v_req       public.requests;
  v_first     text;
  v_unlocked  boolean;
  v_purpose   text;
  v_amount    integer;
  v_credit_c  integer;
  v_rate      record;
  v_split     jsonb;
  v_received  integer;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if not (public.is_admin() or exists (
    select 1 from public.vendor_profiles vp
     where vp.id = v_b.vendor_profile_id and vp.user_id = v_uid)) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select r.* into v_req
    from public.requests r
    join public.missions m on m.request_id = r.id
   where m.id = v_b.mission_id
   limit 1;

  select nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), '')
    into v_first
    from public.profiles p where p.id = v_b.buyer_user_id;

  -- The address opens when the inspection fee or the fixed price has been paid.
  v_unlocked := exists (
    select 1 from public.payments p
     where p.status in ('paid', 'partially_refunded')
       and p.purpose in ('inspection_fee', 'inspection_balance', 'service_payment', 'booking', 'job_balance')
       and (p.booking_id = v_b.id
            or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id)));

  -- What the vendor receives for the stage the buyer is about to pay (or has just paid).
  v_purpose := case v_b.current_stage
    when 'inspection_fee' then 'inspection_fee'
    when 'pay_balance'    then 'inspection_balance'
    when 'pay'            then case when coalesce(v_b.credited_fee_minor, 0) > 0
                                    then 'inspection_balance' else 'service_payment' end
    else null end;
  v_amount := case v_purpose
    when 'inspection_fee'     then v_b.inspection_fee_minor
    when 'inspection_balance' then v_b.balance_minor
    when 'service_payment'    then v_b.job_price_minor
    else null end;

  if v_purpose is not null and coalesce(v_amount, 0) > 0 then
    select coalesce(sum(p.commission_minor), 0)::integer into v_credit_c
      from public.payments p
     where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
       and (p.booking_id = v_b.id
            or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id));
    select * into v_rate from public.get_active_rate_settings();
    if found then
      v_split := public.split_payment(v_amount, v_purpose, row_to_json(v_rate)::jsonb,
        case when v_purpose = 'inspection_balance' then v_credit_c else 0 end,
        case when v_purpose = 'inspection_balance' then v_b.job_price_minor else null end);
    end if;
  end if;

  select coalesce(sum(p.vendor_amount_minor), 0)::integer into v_received
    from public.payments p
   where p.status in ('paid', 'partially_refunded')
     and (p.booking_id = v_b.id
          or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id));

  return jsonb_build_object(
    'buyer_first_name',  v_first,
    'area_slug',         v_req.area_slug,
    'visit_at',          coalesce(v_b.visit_scheduled_at, v_b.scheduled_at),
    'address_unlocked',  v_unlocked,
    'address',           case when v_unlocked then nullif(btrim(coalesce(v_req.need_payload->'structured'->>'venueText', v_req.need_payload->'location'->>'venueText', '')), '') end,
    'preview_purpose',   v_purpose,
    'preview_receive_minor', case when v_split is null then null else (v_split->>'vendor_amount_minor')::integer end,
    'received_minor',    v_received
  );
end;
$$;

revoke all on function public.get_booking_vendor_card(uuid) from public, anon;
grant execute on function public.get_booking_vendor_card(uuid) to authenticated, service_role;

-- Live updates for the booking screens (row security still decides who receives what).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.bookings;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.booking_events;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;
