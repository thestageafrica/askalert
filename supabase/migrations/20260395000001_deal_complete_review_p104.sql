-- Prompt 104: deal → pay → complete → review (inspection + simple job fulfilment).
-- Down: supabase/rollbacks/20260395000001_deal_complete_review_p104.down.sql

-- ---------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------
alter table public.bookings
  add column if not exists quote_id uuid references public.quotes (id) on delete set null,
  add column if not exists scheduled_at timestamptz,
  add column if not exists schedule_note text,
  add column if not exists slot_label text,
  add column if not exists slot_held_until timestamptz,
  add column if not exists started_at timestamptz,
  add column if not exists buyer_confirmed_at timestamptz,
  add column if not exists auto_completed boolean not null default false;

create index if not exists bookings_quote_idx on public.bookings (quote_id);

alter table public.inspection_bookings
  add column if not exists quote_id uuid references public.quotes (id) on delete set null,
  add column if not exists scheduled_at timestamptz,
  add column if not exists fee_paid_at timestamptz,
  add column if not exists credit_valid_days integer not null default 14,
  add column if not exists platform_share_pct numeric not null default 20,
  add column if not exists platform_share_min_minor integer not null default 0,
  add column if not exists commission_pct numeric not null default 10,
  add column if not exists job_booking_id uuid references public.bookings (id) on delete set null;

create index if not exists inspection_bookings_quote_idx on public.inspection_bookings (quote_id);

create table if not exists public.vendor_slot_holds (
  id uuid primary key default gen_random_uuid(),
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete cascade,
  inspection_booking_id uuid references public.inspection_bookings (id) on delete cascade,
  request_id uuid references public.requests (id) on delete set null,
  slot_label text not null,
  held_until timestamptz not null,
  status text not null default 'held'
    check (status in ('held', 'released', 'consumed')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint vendor_slot_holds_target_check check (
    booking_id is not null or inspection_booking_id is not null
  )
);

create index if not exists vendor_slot_holds_vendor_idx
  on public.vendor_slot_holds (vendor_profile_id, held_until)
  where status = 'held';

drop trigger if exists vendor_slot_holds_set_updated_at on public.vendor_slot_holds;
create trigger vendor_slot_holds_set_updated_at
before update on public.vendor_slot_holds
for each row execute function public.set_updated_at();

alter table public.vendor_slot_holds enable row level security;

drop policy if exists vendor_slot_holds_participant_select on public.vendor_slot_holds;
create policy vendor_slot_holds_participant_select on public.vendor_slot_holds
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = vendor_slot_holds.vendor_profile_id and vp.user_id = auth.uid()
    )
    or exists (
      select 1 from public.requests r
      where r.id = vendor_slot_holds.request_id and r.buyer_user_id = auth.uid()
    )
  );

grant select on public.vendor_slot_holds to authenticated;
grant select, insert, update, delete on public.vendor_slot_holds to service_role;

create table if not exists public.booking_change_requests (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public.bookings (id) on delete cascade,
  inspection_booking_id uuid references public.inspection_bookings (id) on delete cascade,
  request_id uuid references public.requests (id) on delete set null,
  requested_by uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('buyer', 'vendor')),
  summary text not null check (char_length(btrim(summary)) between 5 and 2000),
  amount_delta_minor integer not null default 0,
  status text not null default 'open'
    check (status in ('open', 'approved', 'declined', 'cancelled')),
  resolution_note text,
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint booking_change_requests_target_check check (
    booking_id is not null or inspection_booking_id is not null
  )
);

create index if not exists booking_change_requests_booking_idx
  on public.booking_change_requests (booking_id, created_at desc);
create index if not exists booking_change_requests_inspection_idx
  on public.booking_change_requests (inspection_booking_id, created_at desc);

drop trigger if exists booking_change_requests_set_updated_at on public.booking_change_requests;
create trigger booking_change_requests_set_updated_at
before update on public.booking_change_requests
for each row execute function public.set_updated_at();

alter table public.booking_change_requests enable row level security;

drop policy if exists booking_change_requests_participant_select on public.booking_change_requests;
create policy booking_change_requests_participant_select on public.booking_change_requests
  for select to authenticated
  using (
    requested_by = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.bookings b
      where b.id = booking_change_requests.booking_id
        and (b.buyer_user_id = auth.uid() or b.vendor_user_id = auth.uid())
    )
    or exists (
      select 1 from public.inspection_bookings ib
      join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
      where ib.id = booking_change_requests.inspection_booking_id
        and (ib.buyer_user_id = auth.uid() or vp.user_id = auth.uid())
    )
  );

grant select on public.booking_change_requests to authenticated;
grant select, insert, update, delete on public.booking_change_requests to service_role;


-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
create or replace function public.generate_check_in_code(p_seed text)
returns text
language plpgsql
immutable
as $$
declare
  v_value bigint := 0;
  v_i int;
  v_ch int;
begin
  for v_i in 1 .. char_length(coalesce(p_seed, '')) loop
    v_ch := ascii(substr(p_seed, v_i, 1));
    v_value := (v_value * 33 + v_ch) % 10000;
  end loop;
  if v_value = 0 then
    v_value := 4821;
  end if;
  return lpad(v_value::text, 4, '0');
end;
$$;

revoke all on function public.generate_check_in_code(text) from public, anon;
grant execute on function public.generate_check_in_code(text) to authenticated, service_role;

create or replace function public.money_inspection_fee_split(
  p_fee_minor integer,
  p_platform_share_pct numeric default 20,
  p_platform_share_min_minor integer default 0
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_platform integer;
  v_vendor integer;
begin
  if p_fee_minor is null or p_fee_minor < 0 then
    raise exception 'invalid_fee' using errcode = '22023';
  end if;
  v_platform := least(
    p_fee_minor,
    greatest(
      coalesce(p_platform_share_min_minor, 0),
      round((p_fee_minor * coalesce(p_platform_share_pct, 20)) / 100.0)::integer
    )
  );
  v_vendor := p_fee_minor - v_platform;
  return jsonb_build_object(
    'feeMinor', p_fee_minor,
    'commissionMinor', v_platform,
    'vendorShareMinor', v_vendor,
    'platformFeeMinor', v_platform,
    'vendorFeeMinor', v_vendor,
    'mode', 'DIRECT_SPLIT',
    'purpose', 'inspection_fee'
  );
end;
$$;

revoke all on function public.money_inspection_fee_split(integer, numeric, integer) from public, anon;
grant execute on function public.money_inspection_fee_split(integer, numeric, integer)
  to authenticated, service_role;

create or replace function public.request_advance_lifecycle(
  p_request_id uuid,
  p_to public.request_lifecycle
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.requests r
     set lifecycle = p_to,
         updated_at = timezone('utc', now())
   where r.id = p_request_id
     and r.lifecycle is distinct from p_to
     and exists (
       select 1 from public.request_lifecycle_transitions t
        where t.from_state = r.lifecycle and t.to_state = p_to
     );
end;
$$;

revoke all on function public.request_advance_lifecycle(uuid, public.request_lifecycle)
  from public, anon, authenticated;
grant execute on function public.request_advance_lifecycle(uuid, public.request_lifecycle)
  to service_role;

create or replace function public.notify_vendor_booking_event(
  p_vendor_user_id uuid,
  p_event_type text,
  p_title text,
  p_body text,
  p_url text,
  p_data jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_vendor_user_id is null then
    return;
  end if;
  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    p_vendor_user_id::text,
    p_event_type,
    p_title,
    p_body,
    coalesce(p_url, '/vendor/bookings/'),
    coalesce(p_data, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.notify_vendor_booking_event(uuid, text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.notify_vendor_booking_event(uuid, text, text, text, text, jsonb)
  to service_role;


-- ---------------------------------------------------------------------------
-- 3. Fan-out: include fulfilment milestones on buyer channels
-- ---------------------------------------------------------------------------
create or replace function public.buyer_fanout_milestone(
  p_request_id uuid,
  p_milestone text,
  p_payload jsonb default '{}'::jsonb,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
  v_copy jsonb;
  v_muted boolean;
  v_last timestamptz;
  v_interval interval;
  v_channels text[] := array['in_app'];
  v_channel text;
  v_status text;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_title text;
  v_body text;
  v_event_type text;
  v_url text;
  v_notification_id uuid;
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  v_muted := coalesce((v_req.buyer_feedback->>'muted')::boolean, false);
  v_copy := public.buyer_milestone_copy(p_milestone);
  v_title := coalesce(p_payload->>'title', v_copy->>'title');
  v_body := coalesce(p_payload->>'body', v_copy->>'body');
  v_event_type := coalesce(v_copy->>'event_type', 'reminder');
  v_url := '/app/request/' || p_request_id::text;

  if not p_force and p_milestone in ('shortlist_reminder', 'nothing_yet', 'shortlist_ready', 'quotes_ready') then
    v_interval := case p_milestone
      when 'shortlist_reminder' then interval '24 hours'
      when 'nothing_yet' then interval '2 hours'
      else interval '1 hour'
    end;
    v_last := nullif(v_req.buyer_feedback #>> array['lastNudgeAtByMilestone', p_milestone], '')::timestamptz;
    if v_last is not null and v_last > timezone('utc', now()) - v_interval then
      return jsonb_build_object('ok', false, 'reason', 'nudge_limited', 'milestone', p_milestone);
    end if;
  end if;

  if p_milestone = 'shortlist_ready' then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone in (
    'payment_due', 'deal_agreed', 'booking_confirmed',
    'job_completed', 'review_request', 'inspection_scheduled',
    'check_in_code', 'quote_ready_approve', 'job_started', 'claim_update'
  ) then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone in ('first_quote', 'quotes_ready', 'vendors_contacted', 'negotiation_update') then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone = 'admin_update' then
    v_channels := array['in_app', 'admin'];
  end if;

  if v_req.buyer_user_id is not null then
    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (
      v_req.buyer_user_id::text,
      v_event_type,
      v_title,
      v_body,
      v_url,
      jsonb_build_object(
        'request_id', p_request_id,
        'milestone', p_milestone,
        'payload', coalesce(p_payload, '{}'::jsonb),
        'muted', v_muted
      )
    )
    returning id into v_notification_id;
  end if;

  foreach v_channel in array v_channels loop
    if v_muted and v_channel <> 'in_app' then
      v_status := 'muted';
    else
      v_status := case when v_channel = 'in_app' then 'sent' else 'queued' end;
    end if;

    if v_status = 'queued' and exists (
      select 1 from public.buyer_update_deliveries d
       where d.request_id = p_request_id
         and d.milestone = p_milestone
         and d.channel = v_channel
         and d.status = 'queued'
    ) then
      continue;
    end if;

    insert into public.buyer_update_deliveries (
      request_id, buyer_user_id, milestone, channel, status, title, body, payload, reason,
      notification_id
    ) values (
      p_request_id,
      v_req.buyer_user_id,
      p_milestone,
      v_channel,
      v_status,
      v_title,
      v_body,
      coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('url', v_url),
      case when v_status = 'muted' then 'request_muted' else null end,
      v_notification_id
    )
    returning id into v_id;

    v_ids := array_append(v_ids, v_id);
  end loop;

  update public.requests
     set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
       || jsonb_build_object(
            'lastNudgeAtByMilestone',
            coalesce(buyer_feedback->'lastNudgeAtByMilestone', '{}'::jsonb)
              || jsonb_build_object(p_milestone, timezone('utc', now())::text)
          ),
         updated_at = timezone('utc', now())
   where id = p_request_id;

  return jsonb_build_object(
    'ok', true,
    'milestone', p_milestone,
    'delivery_ids', to_jsonb(v_ids),
    'muted', v_muted,
    'channels', to_jsonb(v_channels),
    'notification_id', v_notification_id
  );
end;
$$;

revoke all on function public.buyer_fanout_milestone(uuid, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.buyer_fanout_milestone(uuid, text, jsonb, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Accept quote: slot hold + check-in code + payment_due fan-out
-- ---------------------------------------------------------------------------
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

revoke all on function public.buyer_accept_quote(uuid) from public, anon;
grant execute on function public.buyer_accept_quote(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Vendor schedule / start / complete + buyer confirm + auto-complete
-- ---------------------------------------------------------------------------
create or replace function public.vendor_schedule_booking(
  p_booking_id uuid,
  p_scheduled_at timestamptz,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
  v_request_id uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.status not in ('awaiting_payment', 'paid') then
    raise exception 'booking_not_schedulable' using errcode = '22023';
  end if;
  if p_scheduled_at is null then
    raise exception 'scheduled_at_required' using errcode = '22023';
  end if;

  update public.bookings
     set scheduled_at = p_scheduled_at,
         schedule_note = nullif(btrim(coalesce(p_note, '')), ''),
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  select m.request_id into v_request_id
    from public.missions m where m.id = v_booking.mission_id;

  if v_request_id is not null then
    perform public.request_record_event(
      v_request_id, 'inspection_scheduled', 'app', v_uid,
      jsonb_build_object('bookingId', p_booking_id, 'scheduledAt', p_scheduled_at)
    );
  end if;

  return jsonb_build_object(
    'booking_id', p_booking_id,
    'scheduled_at', p_scheduled_at,
    'schedule_note', nullif(btrim(coalesce(p_note, '')), '')
  );
end;
$$;

revoke all on function public.vendor_schedule_booking(uuid, timestamptz, text) from public, anon;
grant execute on function public.vendor_schedule_booking(uuid, timestamptz, text) to authenticated;

create or replace function public.vendor_start_booking(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
  v_request_id uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.status <> 'paid' then
    raise exception 'booking_not_paid' using errcode = '22023';
  end if;

  update public.bookings
     set started_at = coalesce(started_at, timezone('utc', now())),
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  select m.request_id into v_request_id from public.missions m where m.id = v_booking.mission_id;
  if v_request_id is not null then
    perform public.request_advance_lifecycle(v_request_id, 'IN_PROGRESS');
    perform public.request_record_event(
      v_request_id, 'job_started', 'app', v_uid,
      jsonb_build_object('bookingId', p_booking_id)
    );
  end if;

  return jsonb_build_object(
    'booking_id', p_booking_id,
    'started_at', coalesce(v_booking.started_at, timezone('utc', now())),
    'status', 'paid'
  );
end;
$$;

revoke all on function public.vendor_start_booking(uuid) from public, anon;
grant execute on function public.vendor_start_booking(uuid) to authenticated;

create or replace function public.vendor_mark_booking_completed(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
  v_request_id uuid;
  v_ends timestamptz;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.status <> 'paid' then
    raise exception 'booking_not_paid' using errcode = '22023';
  end if;

  v_ends := timezone('utc', now()) + interval '7 days';

  update public.bookings
     set status = 'completed',
         completed_at = timezone('utc', now()),
         completed_by = 'vendor',
         warranty_starts_at = timezone('utc', now()),
         warranty_ends_at = v_ends,
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  update public.vendor_slot_holds
     set status = 'consumed', updated_at = timezone('utc', now())
   where booking_id = p_booking_id and status = 'held';

  select m.request_id into v_request_id from public.missions m where m.id = v_booking.mission_id;
  if v_request_id is not null then
    perform public.request_advance_lifecycle(v_request_id, 'COMPLETED');
    perform public.request_record_event(
      v_request_id, 'job_completed', 'app', v_uid,
      jsonb_build_object('bookingId', p_booking_id, 'by', 'vendor')
    );
    perform public.request_record_event(
      v_request_id, 'review_request', 'app', v_uid,
      jsonb_build_object('bookingId', p_booking_id)
    );
  end if;

  return jsonb_build_object(
    'booking_id', p_booking_id,
    'status', 'completed',
    'warranty_ends_at', v_ends
  );
end;
$$;

revoke all on function public.vendor_mark_booking_completed(uuid) from public, anon;
grant execute on function public.vendor_mark_booking_completed(uuid) to authenticated;

create or replace function public.buyer_confirm_job_done(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.buyer_confirm_job_done(uuid) from public, anon;
grant execute on function public.buyer_confirm_job_done(uuid) to authenticated;

create or replace function public.service_auto_complete_bookings(
  p_quiet_hours integer default 72
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_n integer := 0;
  v_request_id uuid;
begin
  for r in
    select b.*
      from public.bookings b
     where b.status = 'completed'
       and b.completed_by = 'vendor'
       and b.buyer_confirmed_at is null
       and b.auto_completed = false
       and b.completed_at is not null
       and b.completed_at < timezone('utc', now()) - make_interval(hours => greatest(p_quiet_hours, 1))
     limit 100
  loop
    update public.bookings
       set buyer_confirmed_at = timezone('utc', now()),
           auto_completed = true,
           completed_by = 'system',
           updated_at = timezone('utc', now())
     where id = r.id;

    select m.request_id into v_request_id from public.missions m where m.id = r.mission_id;
    if v_request_id is not null then
      perform public.request_record_event(
        v_request_id, 'review_request', 'system', null,
        jsonb_build_object('bookingId', r.id, 'autoCompleted', true)
      );
    end if;
    v_n := v_n + 1;
  end loop;

  return jsonb_build_object('ok', true, 'auto_completed', v_n);
end;
$$;

revoke all on function public.service_auto_complete_bookings(integer) from public, anon, authenticated;
grant execute on function public.service_auto_complete_bookings(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Reviews + warranty claims + change requests
-- ---------------------------------------------------------------------------
create or replace function public.buyer_submit_review(
  p_booking_id uuid,
  p_rating integer,
  p_comment text default '',
  p_inspection_booking_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
  v_inspection public.inspection_bookings;
  v_vendor uuid;
  v_id uuid;
  v_comment text := coalesce(p_comment, '');
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;
  if char_length(v_comment) > 1000 then
    raise exception 'comment_too_long' using errcode = '22023';
  end if;

  if p_booking_id is not null then
    select * into v_booking from public.bookings where id = p_booking_id for update;
    if not found or v_booking.buyer_user_id is distinct from v_uid then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    if v_booking.status <> 'completed' then
      raise exception 'booking_not_completed' using errcode = '22023';
    end if;
    if exists (select 1 from public.reviews rv where rv.booking_id = p_booking_id) then
      raise exception 'review_exists' using errcode = '22023';
    end if;
    v_vendor := v_booking.vendor_profile_id;
  elsif p_inspection_booking_id is not null then
    select * into v_inspection from public.inspection_bookings where id = p_inspection_booking_id for update;
    if not found or v_inspection.buyer_user_id is distinct from v_uid then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    if v_inspection.state not in ('COMPLETED', 'WARRANTY', 'CLOSED') then
      raise exception 'inspection_not_completed' using errcode = '22023';
    end if;
    if exists (select 1 from public.reviews rv where rv.inspection_booking_id = p_inspection_booking_id) then
      raise exception 'review_exists' using errcode = '22023';
    end if;
    v_vendor := v_inspection.vendor_profile_id;
  else
    raise exception 'target_required' using errcode = '22023';
  end if;

  insert into public.reviews (
    booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id, rating, comment
  ) values (
    p_booking_id, p_inspection_booking_id, v_uid, v_vendor, p_rating, v_comment
  )
  returning id into v_id;

  return jsonb_build_object(
    'review_id', v_id,
    'booking_id', p_booking_id,
    'inspection_booking_id', p_inspection_booking_id,
    'rating', p_rating
  );
end;
$$;

revoke all on function public.buyer_submit_review(uuid, integer, text, uuid) from public, anon;
grant execute on function public.buyer_submit_review(uuid, integer, text, uuid) to authenticated;

create or replace function public.buyer_open_warranty_claim(
  p_booking_id uuid,
  p_summary text,
  p_inspection_booking_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
  v_inspection public.inspection_bookings;
  v_vendor uuid;
  v_request uuid;
  v_id uuid;
  v_summary text := btrim(coalesce(p_summary, ''));
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if char_length(v_summary) < 10 or char_length(v_summary) > 2000 then
    raise exception 'invalid_summary' using errcode = '22023';
  end if;

  if p_booking_id is not null then
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found or v_booking.buyer_user_id is distinct from v_uid then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    if v_booking.status <> 'completed' then
      raise exception 'booking_not_completed' using errcode = '22023';
    end if;
    if v_booking.warranty_ends_at is not null and v_booking.warranty_ends_at < timezone('utc', now()) then
      raise exception 'warranty_expired' using errcode = '22023';
    end if;
    v_vendor := v_booking.vendor_profile_id;
    select m.request_id into v_request from public.missions m where m.id = v_booking.mission_id;
  elsif p_inspection_booking_id is not null then
    select * into v_inspection from public.inspection_bookings where id = p_inspection_booking_id for update;
    if not found or v_inspection.buyer_user_id is distinct from v_uid then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    if v_inspection.state not in ('COMPLETED', 'WARRANTY') then
      raise exception 'inspection_not_claimable' using errcode = '22023';
    end if;
    update public.inspection_bookings
       set state = 'WARRANTY',
           warranty_remedy = case
             when warranty_remedy is null then 'vendor_return'
             when warranty_remedy = 'vendor_return' then 'another_vendor'
             when warranty_remedy = 'another_vendor' then 'goodwill_credit'
             else warranty_remedy
           end,
           updated_at = timezone('utc', now())
     where id = p_inspection_booking_id;
    v_vendor := v_inspection.vendor_profile_id;
    v_request := v_inspection.request_id;
  else
    raise exception 'target_required' using errcode = '22023';
  end if;

  insert into public.claims (
    request_id, booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id,
    kind, status, summary
  ) values (
    v_request, p_booking_id, p_inspection_booking_id, v_uid, v_vendor,
    'warranty_fault_returned', 'open', v_summary
  )
  returning id into v_id;

  if v_request is not null then
    perform public.request_record_event(
      v_request, 'claim_update', 'app', v_uid,
      jsonb_build_object('claimId', v_id, 'kind', 'warranty_fault_returned')
    );
  end if;

  return jsonb_build_object('claim_id', v_id, 'status', 'open');
end;
$$;

revoke all on function public.buyer_open_warranty_claim(uuid, text, uuid) from public, anon;
grant execute on function public.buyer_open_warranty_claim(uuid, text, uuid) to authenticated;

create or replace function public.buyer_request_booking_change(
  p_booking_id uuid,
  p_summary text,
  p_amount_delta_minor integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
  v_request uuid;
  v_id uuid;
  v_summary text := btrim(coalesce(p_summary, ''));
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if char_length(v_summary) < 5 then
    raise exception 'invalid_summary' using errcode = '22023';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found or v_booking.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.status not in ('awaiting_payment', 'paid') then
    raise exception 'booking_not_changeable' using errcode = '22023';
  end if;
  select m.request_id into v_request from public.missions m where m.id = v_booking.mission_id;

  insert into public.booking_change_requests (
    booking_id, request_id, requested_by, role, summary, amount_delta_minor
  ) values (
    p_booking_id, v_request, v_uid, 'buyer', v_summary, coalesce(p_amount_delta_minor, 0)
  )
  returning id into v_id;

  if v_booking.vendor_user_id is not null then
    perform public.notify_vendor_booking_event(
      v_booking.vendor_user_id,
      'change_request',
      'Buyer asked for a change',
      left(v_summary, 120),
      '/vendor/bookings/',
      jsonb_build_object('change_request_id', v_id, 'booking_id', p_booking_id)
    );
  end if;

  return jsonb_build_object('change_request_id', v_id, 'status', 'open');
end;
$$;

revoke all on function public.buyer_request_booking_change(uuid, text, integer) from public, anon;
grant execute on function public.buyer_request_booking_change(uuid, text, integer) to authenticated;

create or replace function public.vendor_resolve_booking_change(
  p_change_id uuid,
  p_decision text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.booking_change_requests;
  v_booking public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'declined') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  select * into v_row from public.booking_change_requests where id = p_change_id for update;
  if not found then
    raise exception 'change_not_found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'open' then
    raise exception 'change_not_open' using errcode = '22023';
  end if;
  select * into v_booking from public.bookings where id = v_row.booking_id;
  if not found or v_booking.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  update public.booking_change_requests
     set status = p_decision,
         resolution_note = nullif(btrim(coalesce(p_note, '')), ''),
         resolved_by = v_uid,
         resolved_at = timezone('utc', now()),
         updated_at = timezone('utc', now())
   where id = p_change_id;

  if p_decision = 'approved' and coalesce(v_row.amount_delta_minor, 0) <> 0 then
    update public.bookings
       set total_minor = greatest(0, total_minor + v_row.amount_delta_minor),
           updated_at = timezone('utc', now())
     where id = v_booking.id
       and status = 'awaiting_payment';
  end if;

  return jsonb_build_object('change_request_id', p_change_id, 'status', p_decision);
end;
$$;

revoke all on function public.vendor_resolve_booking_change(uuid, text, text) from public, anon;
grant execute on function public.vendor_resolve_booking_change(uuid, text, text) to authenticated;


-- ---------------------------------------------------------------------------
-- 7. Inspection journey RPCs + fee / job payments
-- ---------------------------------------------------------------------------
create or replace function public.inspection_apply_event(
  p_booking_id uuid,
  p_event_type text,
  p_event_id text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ib public.inspection_bookings;
  v_vendor_user uuid;
  v_from text;
  v_to text;
  v_ids jsonb;
  v_quote jsonb;
  v_parts integer;
  v_labour integer;
  v_other integer;
  v_total integer;
  v_warranty integer;
  v_code text;
  v_at timestamptz;
  v_credit boolean;
  v_fee_paid_at timestamptz;
  v_split jsonb;
  v_platform_fee integer;
  v_vendor_fee integer;
  v_credit_minor integer;
  v_buyer_job integer;
  v_platform_job integer;
  v_vendor_job integer;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_event_id, '')), '') is null then
    raise exception 'event_id_required' using errcode = '22023';
  end if;

  select * into v_ib from public.inspection_bookings where id = p_booking_id for update;
  if not found then
    raise exception 'inspection_not_found' using errcode = 'P0002';
  end if;

  select vp.user_id into v_vendor_user
    from public.vendor_profiles vp where vp.id = v_ib.vendor_profile_id;

  if v_ib.buyer_user_id is distinct from v_uid and v_vendor_user is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_ids := coalesce(v_ib.applied_event_ids, '[]'::jsonb);
  if exists (
    select 1 from jsonb_array_elements_text(v_ids) x where x = p_event_id
  ) then
    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'inspection_booking_id', p_booking_id,
      'state', v_ib.state
    );
  end if;

  v_from := v_ib.state;
  v_at := coalesce(nullif(p_payload->>'at', '')::timestamptz, timezone('utc', now()));

  if p_event_type = 'schedule' and v_from = 'ACCEPTED' then
    v_to := 'SCHEDULED';
  elsif p_event_type = 'arrive' and v_from = 'FEE_PAID' then
    v_code := coalesce(p_payload->>'code', '');
    if v_code is distinct from v_ib.check_in_code then
      raise exception 'check_in_mismatch' using errcode = '22023';
    end if;
    if v_vendor_user is distinct from v_uid then
      raise exception 'vendor_only' using errcode = '42501';
    end if;
    v_to := 'ARRIVED';
  elsif p_event_type = 'submit_quote' and v_from = 'ARRIVED' then
    if v_vendor_user is distinct from v_uid then
      raise exception 'vendor_only' using errcode = '42501';
    end if;
    v_parts := coalesce((p_payload->>'partsMinor')::integer, 0);
    v_labour := coalesce((p_payload->>'labourMinor')::integer, 0);
    v_other := coalesce((p_payload->>'otherMinor')::integer, 0);
    if v_parts < 0 or v_labour < 0 or v_other < 0 then
      raise exception 'invalid_quote_lines' using errcode = '22023';
    end if;
    v_total := v_parts + v_labour + v_other;
    v_warranty := coalesce((p_payload->>'warrantyDays')::integer, 7);
    v_quote := jsonb_build_object(
      'partsMinor', v_parts,
      'labourMinor', v_labour,
      'otherMinor', v_other,
      'totalMinor', v_total,
      'warrantyDays', v_warranty,
      'submittedAt', v_at
    );
    v_to := 'QUOTE_SUBMITTED';
  elsif p_event_type = 'approve_quote' and v_from = 'QUOTE_SUBMITTED' then
    if v_ib.buyer_user_id is distinct from v_uid then
      raise exception 'buyer_only' using errcode = '42501';
    end if;
    v_to := 'QUOTE_APPROVED';
  elsif p_event_type = 'start' and v_from = 'JOB_PAID' then
    if v_vendor_user is distinct from v_uid then
      raise exception 'vendor_only' using errcode = '42501';
    end if;
    v_to := 'IN_PROGRESS';
  elsif p_event_type = 'complete' and v_from = 'IN_PROGRESS' then
    v_to := 'COMPLETED';
  elsif p_event_type = 'close' and v_from in ('QUOTE_SUBMITTED', 'WARRANTY', 'COMPLETED') then
    v_to := 'CLOSED';
  elsif p_event_type = 'decline' and v_from in ('INSPECTION_REQUESTED', 'ACCEPTED') then
    if v_ib.buyer_user_id is distinct from v_uid then
      raise exception 'buyer_only' using errcode = '42501';
    end if;
    v_to := 'DECLINED';
  elsif p_event_type = 'cancel' and v_from in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED') then
    v_to := 'CANCELLED';
  elsif p_event_type = 'fault_returned' and v_from in ('COMPLETED', 'WARRANTY') then
    if v_ib.buyer_user_id is distinct from v_uid then
      raise exception 'buyer_only' using errcode = '42501';
    end if;
    v_to := 'WARRANTY';
  else
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  update public.inspection_bookings
     set state = v_to,
         scheduled_at = case
           when p_event_type = 'schedule' then coalesce(
             nullif(p_payload->>'scheduledAt', '')::timestamptz,
             timezone('utc', now()) + interval '1 day'
           )
           else scheduled_at
         end,
         quote = case when p_event_type = 'submit_quote' then coalesce(quote, '{}'::jsonb) || v_quote else quote end,
         warranty_remedy = case
           when p_event_type = 'fault_returned' and warranty_remedy is null then 'vendor_return'
           when p_event_type = 'fault_returned' and warranty_remedy = 'vendor_return' then 'another_vendor'
           when p_event_type = 'fault_returned' and warranty_remedy = 'another_vendor' then 'goodwill_credit'
           else warranty_remedy
         end,
         applied_event_ids = v_ids || to_jsonb(p_event_id::text),
         updated_at = timezone('utc', now())
   where id = p_booking_id
  returning * into v_ib;

  insert into public.inspection_events (booking_id, event_id, event_type, from_state, to_state)
  values (p_booking_id, p_event_id, p_event_type, v_from, v_to)
  on conflict (booking_id, event_id) do nothing;

  if v_ib.request_id is not null then
    if p_event_type = 'schedule' then
      perform public.request_record_event(
        v_ib.request_id, 'inspection_scheduled', 'app', v_uid,
        jsonb_build_object('inspectionBookingId', p_booking_id, 'scheduledAt', v_ib.scheduled_at)
      );
    elsif p_event_type = 'submit_quote' then
      perform public.request_record_event(
        v_ib.request_id, 'quote_ready_approve', 'app', v_uid,
        jsonb_build_object('inspectionBookingId', p_booking_id, 'totalMinor', v_quote->>'totalMinor')
      );
    elsif p_event_type = 'start' then
      perform public.request_record_event(
        v_ib.request_id, 'job_started', 'app', v_uid,
        jsonb_build_object('inspectionBookingId', p_booking_id)
      );
    elsif p_event_type = 'complete' then
      perform public.request_advance_lifecycle(v_ib.request_id, 'COMPLETED');
      perform public.request_record_event(
        v_ib.request_id, 'job_completed', 'app', v_uid,
        jsonb_build_object('inspectionBookingId', p_booking_id)
      );
      perform public.request_record_event(
        v_ib.request_id, 'review_request', 'app', v_uid,
        jsonb_build_object('inspectionBookingId', p_booking_id)
      );
    end if;
  end if;

  -- Silence unused vars for compile hygiene on credit path reserved for pay_job via payment confirm
  v_fee_paid_at := v_ib.fee_paid_at;
  v_credit := v_fee_paid_at is not null;
  v_split := v_ib.split;
  v_platform_fee := coalesce((v_split->>'platformFeeMinor')::integer, 0);
  v_vendor_fee := coalesce((v_split->>'vendorFeeMinor')::integer, 0);
  v_credit_minor := coalesce((v_split->>'creditMinor')::integer, 0);
  v_buyer_job := coalesce((v_split->>'buyerJobMinor')::integer, 0);
  v_platform_job := coalesce((v_split->>'platformJobMinor')::integer, 0);
  v_vendor_job := coalesce((v_split->>'vendorJobMinor')::integer, 0);

  return jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'inspection_booking_id', p_booking_id,
    'from_state', v_from,
    'state', v_to,
    'check_in_code', v_ib.check_in_code,
    'quote', v_ib.quote,
    'split', v_ib.split,
    'scheduled_at', v_ib.scheduled_at,
    'fee_paid_at', v_ib.fee_paid_at,
    'credit_hint', v_credit,
    'amounts', jsonb_build_object(
      'platformFeeMinor', v_platform_fee,
      'vendorFeeMinor', v_vendor_fee,
      'creditMinor', v_credit_minor,
      'buyerJobMinor', v_buyer_job,
      'platformJobMinor', v_platform_job,
      'vendorJobMinor', v_vendor_job
    )
  );
end;
$$;

revoke all on function public.inspection_apply_event(uuid, text, text, jsonb) from public, anon;
grant execute on function public.inspection_apply_event(uuid, text, text, jsonb) to authenticated;

create or replace function public.buyer_initiate_inspection_payment(
  p_inspection_booking_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ib public.inspection_bookings;
  v_settings public.payment_provider_settings;
  v_split jsonb;
  v_existing public.payments;
  v_payment_id uuid;
  v_tx_ref text;
  v_key text;
  v_subaccount text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_ib from public.inspection_bookings where id = p_inspection_booking_id for update;
  if not found or v_ib.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_ib.state not in ('ACCEPTED', 'SCHEDULED') then
    raise exception 'inspection_not_payable' using errcode = '22023';
  end if;

  if v_ib.state = 'ACCEPTED' then
    update public.inspection_bookings
       set state = 'SCHEDULED',
           scheduled_at = coalesce(scheduled_at, timezone('utc', now()) + interval '1 day'),
           updated_at = timezone('utc', now())
     where id = p_inspection_booking_id
    returning * into v_ib;
  end if;

  select * into v_settings from public.payment_provider_settings where id = 'default';
  if not found then
    raise exception 'provider_settings_missing' using errcode = 'P0002';
  end if;

  v_key := nullif(trim(coalesce(p_idempotency_key, '')), '');
  if v_key is not null then
    select * into v_existing from public.payments where idempotency_key = v_key;
    if found then
      return jsonb_build_object(
        'payment_id', v_existing.id,
        'tx_ref', v_existing.tx_ref,
        'status', v_existing.status,
        'amount_minor', v_existing.amount_minor,
        'currency', v_existing.currency,
        'sandbox', v_settings.sandbox,
        'checkout_url', v_existing.checkout_url,
        'split', v_existing.split,
        'idempotent', true,
        'inspection_booking_id', p_inspection_booking_id
      );
    end if;
  end if;

  select * into v_existing
    from public.payments
   where inspection_booking_id = p_inspection_booking_id
     and purpose = 'inspection_fee'
     and status = 'pending'
   order by created_at desc
   limit 1;
  if found then
    return jsonb_build_object(
      'payment_id', v_existing.id,
      'tx_ref', v_existing.tx_ref,
      'status', v_existing.status,
      'amount_minor', v_existing.amount_minor,
      'currency', v_existing.currency,
      'sandbox', v_settings.sandbox,
      'checkout_url', v_existing.checkout_url,
      'split', v_existing.split,
      'idempotent', true,
      'inspection_booking_id', p_inspection_booking_id
    );
  end if;

  select flutterwave_subaccount_id into v_subaccount
    from public.vendor_profiles where id = v_ib.vendor_profile_id;

  v_split := public.money_inspection_fee_split(
    v_ib.fee_minor, v_ib.platform_share_pct, v_ib.platform_share_min_minor
  ) || jsonb_build_object(
    'vendorSubaccountId', coalesce(v_subaccount, 'sandbox'),
    'mode', 'DIRECT_SPLIT'
  );

  v_tx_ref := 'aa_if_' || replace(p_inspection_booking_id::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payments (
    inspection_booking_id, buyer_user_id, vendor_profile_id, provider, provider_ref,
    purpose, amount_minor, currency, status, description, mode, tx_ref,
    idempotency_key, split, meta
  ) values (
    p_inspection_booking_id,
    v_uid,
    v_ib.vendor_profile_id,
    case when v_settings.sandbox then 'sandbox' else 'flutterwave' end,
    null,
    'inspection_fee',
    v_ib.fee_minor,
    v_ib.currency,
    'pending',
    'Inspection visit fee',
    'DIRECT_SPLIT',
    v_tx_ref,
    v_key,
    v_split,
    jsonb_build_object('sandbox', v_settings.sandbox)
  )
  returning id into v_payment_id;

  if v_ib.request_id is not null then
    perform public.request_record_event(
      v_ib.request_id, 'payment_due', 'app', v_uid,
      jsonb_build_object('inspectionBookingId', p_inspection_booking_id, 'paymentId', v_payment_id)
    );
  end if;

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'tx_ref', v_tx_ref,
    'status', 'pending',
    'amount_minor', v_ib.fee_minor,
    'currency', v_ib.currency,
    'sandbox', v_settings.sandbox,
    'checkout_url', null,
    'split', v_split,
    'inspection_booking_id', p_inspection_booking_id,
    'redirect_url', rtrim(v_settings.redirect_base_url, '/') || '/app/payment/return/?payment=' || v_payment_id::text
  );
end;
$$;

revoke all on function public.buyer_initiate_inspection_payment(uuid, text) from public, anon;
grant execute on function public.buyer_initiate_inspection_payment(uuid, text) to authenticated;

create or replace function public.buyer_initiate_inspection_job_payment(
  p_inspection_booking_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ib public.inspection_bookings;
  v_settings public.payment_provider_settings;
  v_existing public.payments;
  v_payment_id uuid;
  v_tx_ref text;
  v_key text;
  v_subaccount text;
  v_job_minor integer;
  v_fee_paid_at timestamptz;
  v_credit boolean;
  v_credit_minor integer;
  v_buyer_job integer;
  v_commission integer;
  v_platform_fee integer;
  v_platform_job integer;
  v_vendor_job integer;
  v_split jsonb;
  v_quote_total integer;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_ib from public.inspection_bookings where id = p_inspection_booking_id for update;
  if not found or v_ib.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_ib.state <> 'QUOTE_APPROVED' then
    raise exception 'inspection_not_job_payable' using errcode = '22023';
  end if;

  v_quote_total := coalesce((v_ib.quote->>'totalMinor')::integer, 0);
  if v_quote_total <= 0 then
    raise exception 'quote_missing' using errcode = '22023';
  end if;

  select * into v_settings from public.payment_provider_settings where id = 'default';
  if not found then
    raise exception 'provider_settings_missing' using errcode = 'P0002';
  end if;

  v_key := nullif(trim(coalesce(p_idempotency_key, '')), '');
  if v_key is not null then
    select * into v_existing from public.payments where idempotency_key = v_key;
    if found then
      return jsonb_build_object(
        'payment_id', v_existing.id,
        'status', v_existing.status,
        'amount_minor', v_existing.amount_minor,
        'sandbox', v_settings.sandbox,
        'split', v_existing.split,
        'idempotent', true,
        'inspection_booking_id', p_inspection_booking_id
      );
    end if;
  end if;

  select * into v_existing
    from public.payments
   where inspection_booking_id = p_inspection_booking_id
     and purpose = 'job_balance'
     and status = 'pending'
   order by created_at desc
   limit 1;
  if found then
    return jsonb_build_object(
      'payment_id', v_existing.id,
      'status', v_existing.status,
      'amount_minor', v_existing.amount_minor,
      'sandbox', v_settings.sandbox,
      'split', v_existing.split,
      'idempotent', true,
      'inspection_booking_id', p_inspection_booking_id
    );
  end if;

  v_fee_paid_at := v_ib.fee_paid_at;
  v_credit := v_fee_paid_at is not null
    and v_fee_paid_at + make_interval(days => v_ib.credit_valid_days) >= timezone('utc', now());
  v_credit_minor := case when v_credit then least(v_ib.fee_minor, v_quote_total) else 0 end;
  v_buyer_job := v_quote_total - v_credit_minor;
  v_commission := round((v_quote_total * v_ib.commission_pct) / 100.0)::integer;
  v_platform_fee := coalesce((v_ib.split->>'platformFeeMinor')::integer, 0);
  v_platform_job := least(v_buyer_job, case when v_credit then greatest(0, v_commission - v_platform_fee) else v_commission end);
  v_vendor_job := v_buyer_job - v_platform_job;
  v_job_minor := v_buyer_job;

  select flutterwave_subaccount_id into v_subaccount
    from public.vendor_profiles where id = v_ib.vendor_profile_id;

  v_split := jsonb_build_object(
    'feeMinor', v_ib.fee_minor,
    'platformFeeMinor', v_platform_fee,
    'vendorFeeMinor', coalesce((v_ib.split->>'vendorFeeMinor')::integer, 0),
    'creditMinor', v_credit_minor,
    'buyerJobMinor', v_buyer_job,
    'platformJobMinor', v_platform_job,
    'vendorJobMinor', v_vendor_job,
    'commissionMinor', v_platform_job,
    'vendorShareMinor', v_vendor_job,
    'jobTotalMinor', v_quote_total,
    'mode', 'DIRECT_SPLIT',
    'purpose', 'job_balance',
    'vendorSubaccountId', coalesce(v_subaccount, 'sandbox')
  );

  v_tx_ref := 'aa_ij_' || replace(p_inspection_booking_id::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payments (
    inspection_booking_id, buyer_user_id, vendor_profile_id, provider,
    purpose, amount_minor, currency, status, description, mode, tx_ref,
    idempotency_key, split, meta
  ) values (
    p_inspection_booking_id,
    v_uid,
    v_ib.vendor_profile_id,
    case when v_settings.sandbox then 'sandbox' else 'flutterwave' end,
    'job_balance',
    v_job_minor,
    v_ib.currency,
    'pending',
    'Inspection job balance',
    'DIRECT_SPLIT',
    v_tx_ref,
    v_key,
    v_split,
    jsonb_build_object('sandbox', v_settings.sandbox)
  )
  returning id into v_payment_id;

  update public.inspection_bookings
     set split = coalesce(split, '{}'::jsonb) || v_split,
         updated_at = timezone('utc', now())
   where id = p_inspection_booking_id;

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'tx_ref', v_tx_ref,
    'status', 'pending',
    'amount_minor', v_job_minor,
    'currency', v_ib.currency,
    'sandbox', v_settings.sandbox,
    'checkout_url', null,
    'split', v_split,
    'inspection_booking_id', p_inspection_booking_id,
    'redirect_url', rtrim(v_settings.redirect_base_url, '/') || '/app/payment/return/?payment=' || v_payment_id::text
  );
end;
$$;

revoke all on function public.buyer_initiate_inspection_job_payment(uuid, text) from public, anon;
grant execute on function public.buyer_initiate_inspection_job_payment(uuid, text) to authenticated;

-- Checkout: inspection path initiates fee payment after accept
create or replace function public.buyer_checkout_quote(
  p_quote_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_accept jsonb;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_pay jsonb;
begin
  v_accept := public.buyer_accept_quote(p_quote_id);
  v_booking_id := (v_accept->>'booking_id')::uuid;
  v_inspection_id := (v_accept->>'inspection_booking_id')::uuid;

  if v_booking_id is not null then
    v_pay := public.buyer_initiate_booking_payment(v_booking_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  if v_inspection_id is not null then
    v_pay := public.buyer_initiate_inspection_payment(v_inspection_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  return v_accept || jsonb_build_object('payment', null);
end;
$$;

revoke all on function public.buyer_checkout_quote(uuid, text) from public, anon;
grant execute on function public.buyer_checkout_quote(uuid, text) to authenticated;


-- ---------------------------------------------------------------------------
-- 8. Payment confirm: inspection fee / job balance + lifecycle + check-in notify
-- ---------------------------------------------------------------------------
create or replace function public.service_confirm_payment_verified(
  p_payment_id uuid,
  p_provider_ref text default null,
  p_provider_event_id text default null,
  p_event_type text default 'charge.completed'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.payments;
  v_booking public.bookings;
  v_split jsonb;
  v_vendor_share integer;
  v_commission integer;
  v_payout_id uuid;
  v_invoice_id uuid;
  v_invoice_no text;
  v_request_id uuid;
  v_ib public.inspection_bookings;
  v_vendor_user uuid;
  v_event_id uuid;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  if p_provider_event_id is not null then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payment_id, payload, status, applied_at
    ) values (
      coalesce(v_pay.provider, 'flutterwave'),
      p_provider_event_id,
      coalesce(p_event_type, 'charge.completed'),
      p_payment_id,
      jsonb_build_object('provider_ref', p_provider_ref),
      'applied',
      timezone('utc', now())
    )
    on conflict (provider, provider_event_id) do nothing
    returning id into v_event_id;

    if v_event_id is null and v_pay.status = 'paid' then
      return jsonb_build_object(
        'ok', true,
        'idempotent', true,
        'payment_id', p_payment_id,
        'status', 'paid',
        'booking_id', v_pay.booking_id,
        'inspection_booking_id', v_pay.inspection_booking_id
      );
    end if;
  end if;

  if v_pay.status = 'paid' then
    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'payment_id', p_payment_id,
      'status', 'paid',
      'booking_id', v_pay.booking_id,
      'inspection_booking_id', v_pay.inspection_booking_id,
      'payout_id', (select id from public.payouts where payment_id = p_payment_id limit 1)
    );
  end if;

  if v_pay.status not in ('pending', 'failed') then
    raise exception 'payment_not_confirmable' using errcode = '22023';
  end if;

  v_split := v_pay.split;
  v_vendor_share := coalesce((v_split->>'vendorShareMinor')::integer, 0);
  v_commission := coalesce((v_split->>'commissionMinor')::integer, 0);

  update public.payments
     set status = 'paid',
         provider_ref = coalesce(p_provider_ref, provider_ref),
         paid_at = timezone('utc', now()),
         verified_at = timezone('utc', now()),
         failed_reason = null,
         updated_at = timezone('utc', now())
   where id = p_payment_id;

  insert into public.ledger_entries (
    payment_id, booking_id, account, direction, amount_minor, currency, memo
  ) values
    (p_payment_id, v_pay.booking_id, 'buyer_cash', 'debit', v_pay.amount_minor, v_pay.currency, 'Buyer charge'),
    (p_payment_id, v_pay.booking_id, 'platform_revenue', 'credit', greatest(v_commission, 0), v_pay.currency, 'Commission'),
    (p_payment_id, v_pay.booking_id, 'vendor_payable', 'credit', greatest(v_vendor_share, 0), v_pay.currency, 'Vendor share');

  if v_pay.booking_id is not null then
    update public.bookings
       set status = 'paid',
           updated_at = timezone('utc', now())
     where id = v_pay.booking_id
       and status = 'awaiting_payment'
    returning * into v_booking;

    update public.vendor_slot_holds
       set status = 'consumed', updated_at = timezone('utc', now())
     where booking_id = v_pay.booking_id and status = 'held';

    select m.request_id into v_request_id
      from public.bookings b
      join public.missions m on m.id = b.mission_id
     where b.id = v_pay.booking_id;

    if v_request_id is not null then
      perform public.request_advance_lifecycle(v_request_id, 'IN_PROGRESS');
      perform public.request_record_event(
        v_request_id, 'job_started', 'system', null,
        jsonb_build_object('bookingId', v_pay.booking_id, 'paymentId', p_payment_id, 'paid', true)
      );
    end if;

    if v_pay.vendor_profile_id is not null and v_vendor_share > 0 then
      insert into public.payouts (
        vendor_profile_id, payment_id, booking_id, amount_minor, currency,
        status, flutterwave_subaccount_id
      )
      select
        v_pay.vendor_profile_id,
        p_payment_id,
        v_pay.booking_id,
        v_vendor_share,
        v_pay.currency,
        'pending',
        vp.flutterwave_subaccount_id
      from public.vendor_profiles vp
      where vp.id = v_pay.vendor_profile_id
      returning id into v_payout_id;

      if v_payout_id is not null then
        insert into public.ledger_entries (
          payment_id, payout_id, booking_id, account, direction, amount_minor, currency, memo
        ) values (
          p_payment_id, v_payout_id, v_pay.booking_id,
          'vendor_payout_pending', 'credit', v_vendor_share, v_pay.currency, 'Payout queued'
        );
      end if;
    end if;
  end if;

  if v_pay.inspection_booking_id is not null then
    select * into v_ib from public.inspection_bookings where id = v_pay.inspection_booking_id for update;
    if found then
      if v_pay.purpose = 'inspection_fee' then
        update public.inspection_bookings
           set state = 'FEE_PAID',
               fee_paid_at = timezone('utc', now()),
               check_in_code = coalesce(check_in_code, public.generate_check_in_code(id::text)),
               split = coalesce(split, '{}'::jsonb) || coalesce(v_split, '{}'::jsonb),
               updated_at = timezone('utc', now())
         where id = v_pay.inspection_booking_id
        returning * into v_ib;

        if v_ib.request_id is not null then
          perform public.request_record_event(
            v_ib.request_id, 'check_in_code', 'system', null,
            jsonb_build_object(
              'inspectionBookingId', v_ib.id,
              'checkInCode', v_ib.check_in_code
            )
          );
        end if;
      elsif v_pay.purpose = 'job_balance' then
        update public.inspection_bookings
           set state = 'JOB_PAID',
               split = coalesce(split, '{}'::jsonb) || coalesce(v_split, '{}'::jsonb),
               updated_at = timezone('utc', now())
         where id = v_pay.inspection_booking_id
        returning * into v_ib;

        if v_ib.request_id is not null then
          perform public.request_advance_lifecycle(v_ib.request_id, 'IN_PROGRESS');
        end if;
      else
        update public.inspection_bookings
           set state = case
                 when state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED') then 'FEE_PAID'
                 else state
               end,
               fee_paid_at = coalesce(fee_paid_at, timezone('utc', now())),
               updated_at = timezone('utc', now())
         where id = v_pay.inspection_booking_id
        returning * into v_ib;
      end if;

      select vp.user_id into v_vendor_user
        from public.vendor_profiles vp where vp.id = v_ib.vendor_profile_id;

      if v_pay.vendor_profile_id is not null and v_vendor_share > 0 then
        insert into public.payouts (
          vendor_profile_id, payment_id, booking_id, amount_minor, currency,
          status, flutterwave_subaccount_id
        )
        select
          v_pay.vendor_profile_id,
          p_payment_id,
          null,
          v_vendor_share,
          v_pay.currency,
          'pending',
          vp.flutterwave_subaccount_id
        from public.vendor_profiles vp
        where vp.id = v_pay.vendor_profile_id
        returning id into v_payout_id;

        if v_payout_id is not null then
          insert into public.ledger_entries (
            payment_id, payout_id, account, direction, amount_minor, currency, memo
          ) values (
            p_payment_id, v_payout_id,
            'vendor_payout_pending', 'credit', v_vendor_share, v_pay.currency, 'Payout queued'
          );
        end if;
      end if;

      if v_vendor_user is not null then
        perform public.notify_vendor_booking_event(
          v_vendor_user,
          'payment_confirmed',
          'Inspection payment confirmed',
          'A visit or job payment cleared. Open bookings to continue.',
          '/vendor/bookings/',
          jsonb_build_object(
            'inspection_booking_id', v_pay.inspection_booking_id,
            'payment_id', p_payment_id,
            'purpose', v_pay.purpose
          )
        );
      end if;
    end if;
  end if;

  v_invoice_no := 'INV-' || lpad(nextval('public.invoice_number_seq')::text, 6, '0');
  insert into public.invoices (
    invoice_number, payment_id, booking_id, buyer_user_id, vendor_profile_id,
    kind, lines, total_minor, currency
  ) values (
    v_invoice_no,
    p_payment_id,
    v_pay.booking_id,
    v_pay.buyer_user_id,
    v_pay.vendor_profile_id,
    'payment',
    jsonb_build_array(
      jsonb_build_object('label', 'Total', 'amountMinor', v_pay.amount_minor),
      jsonb_build_object('label', 'AskAlert commission', 'amountMinor', v_commission),
      jsonb_build_object('label', 'Vendor share', 'amountMinor', v_vendor_share)
    ),
    v_pay.amount_minor,
    v_pay.currency
  )
  returning id into v_invoice_id;

  if v_pay.buyer_user_id is not null then
    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (
      v_pay.buyer_user_id::text,
      'booking_confirmed',
      'Payment confirmed',
      'Your payment went through. The vendor can start when ready.',
      '/app/invoices/',
      jsonb_build_object(
        'payment_id', p_payment_id,
        'booking_id', v_pay.booking_id,
        'inspection_booking_id', v_pay.inspection_booking_id
      )
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'payment_id', p_payment_id,
    'status', 'paid',
    'booking_id', v_pay.booking_id,
    'inspection_booking_id', v_pay.inspection_booking_id,
    'invoice_id', v_invoice_id,
    'invoice_number', v_invoice_no,
    'payout_id', v_payout_id,
    'split', v_split
  );
end;
$$;

revoke all on function public.service_confirm_payment_verified(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.service_confirm_payment_verified(uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 9. Read models: buyer inspection + enriched booking views
-- ---------------------------------------------------------------------------
create or replace function public.buyer_get_inspection_booking(p_inspection_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', ib.id,
    'request_id', ib.request_id,
    'quote_id', ib.quote_id,
    'vendor_profile_id', ib.vendor_profile_id,
    'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
    'state', ib.state,
    'fee_minor', ib.fee_minor,
    'currency', ib.currency,
    'check_in_code', ib.check_in_code,
    'scheduled_at', ib.scheduled_at,
    'fee_paid_at', ib.fee_paid_at,
    'quote', ib.quote,
    'split', ib.split,
    'warranty_remedy', ib.warranty_remedy,
    'credit_valid_days', ib.credit_valid_days,
    'created_at', ib.created_at,
    'updated_at', ib.updated_at,
    'has_review', exists (
      select 1 from public.reviews rv where rv.inspection_booking_id = ib.id
    )
  )
  into v_row
  from public.inspection_bookings ib
  join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
  where ib.id = p_inspection_booking_id
    and (
      ib.buyer_user_id = v_uid
      or vp.user_id = v_uid
      or public.is_admin()
    );

  if v_row is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

revoke all on function public.buyer_get_inspection_booking(uuid) from public, anon;
grant execute on function public.buyer_get_inspection_booking(uuid) to authenticated;

create or replace function public.buyer_get_inspection_for_quote(p_quote_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select ib.id into v_id
    from public.inspection_bookings ib
    join public.quotes q on q.id = coalesce(ib.quote_id, (ib.quote->>'quote_id')::uuid)
   where q.id = p_quote_id
     and (ib.buyer_user_id = v_uid or q.vendor_user_id = v_uid or public.is_admin())
   order by ib.created_at desc
   limit 1;
  if v_id is null then
    return null;
  end if;
  return public.buyer_get_inspection_booking(v_id);
end;
$$;

revoke all on function public.buyer_get_inspection_for_quote(uuid) from public, anon;
grant execute on function public.buyer_get_inspection_for_quote(uuid) to authenticated;

create or replace function public.buyer_get_request(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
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
           where rv.vendor_profile_id = vp.id
        ),
        'rating_count', (
          select count(*)::int
            from public.reviews rv
           where rv.vendor_profile_id = vp.id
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
        'check_in_code', ib.check_in_code,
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

revoke all on function public.vendor_list_bookings() from public, anon;
grant execute on function public.vendor_list_bookings() to authenticated;
