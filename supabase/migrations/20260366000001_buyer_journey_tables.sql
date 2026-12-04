-- Prompt 64: buyer journey tables (saved_vendors, payments, reviews, claims, support_tickets)
-- and buyer RPCs (buyer_create_request, buyer_cancel_request, buyer_accept_offer,
-- buyer_confirm_job_done, buyer_list_requests).
-- Reuses existing requests, missions, offers, bookings, and inspection_bookings tables.

-- ---------------------------------------------------------------------------
-- 1. saved_vendors
-- ---------------------------------------------------------------------------
create table if not exists public.saved_vendors (
  id uuid primary key default gen_random_uuid(),
  buyer_user_id uuid not null references public.profiles (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  unique (buyer_user_id, vendor_profile_id)
);

create index if not exists saved_vendors_buyer_idx
  on public.saved_vendors (buyer_user_id, created_at desc);

alter table public.saved_vendors enable row level security;

drop policy if exists saved_vendors_buyer_all on public.saved_vendors;
create policy saved_vendors_buyer_all on public.saved_vendors
  for all to authenticated
  using (buyer_user_id = auth.uid() or public.is_admin())
  with check (buyer_user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 2. payments (receipts & invoices; integers in kobo, currency NGN)
-- ---------------------------------------------------------------------------
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public.bookings (id) on delete set null,
  inspection_booking_id uuid references public.inspection_bookings (id) on delete set null,
  buyer_user_id uuid not null references public.profiles (id) on delete cascade,
  vendor_profile_id uuid references public.vendor_profiles (id) on delete set null,
  provider text not null default 'flutterwave'
    check (provider in ('flutterwave', 'sandbox')),
  provider_ref text unique,
  purpose text not null
    check (purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'plan')),
  amount_minor integer not null check (amount_minor >= 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'refunded')),
  receipt_number text unique,
  description text not null default '',
  meta jsonb not null default '{}'::jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists payments_buyer_idx
  on public.payments (buyer_user_id, created_at desc);
create index if not exists payments_vendor_idx
  on public.payments (vendor_profile_id, created_at desc);
create index if not exists payments_booking_idx
  on public.payments (booking_id);

drop trigger if exists payments_set_updated_at on public.payments;
create trigger payments_set_updated_at
before update on public.payments
for each row execute function public.set_updated_at();

alter table public.payments enable row level security;

drop policy if exists payments_participant_select on public.payments;
create policy payments_participant_select on public.payments
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = payments.vendor_profile_id
        and vp.user_id = auth.uid()
    )
  );

drop policy if exists payments_service_all on public.payments;
create policy payments_service_all on public.payments
  for all to service_role
  using (true)
  with check (true);

-- ---------------------------------------------------------------------------
-- 3. reviews (buyer rating + optional one vendor reply)
-- ---------------------------------------------------------------------------
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid unique references public.bookings (id) on delete set null,
  inspection_booking_id uuid unique references public.inspection_bookings (id) on delete set null,
  buyer_user_id uuid not null references public.profiles (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 1000),
  vendor_reply text check (vendor_reply is null or char_length(vendor_reply) <= 1000),
  vendor_replied_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint reviews_booking_or_inspection_check check (
    booking_id is not null or inspection_booking_id is not null
  )
);

create index if not exists reviews_vendor_idx
  on public.reviews (vendor_profile_id, created_at desc);
create index if not exists reviews_buyer_idx
  on public.reviews (buyer_user_id, created_at desc);

drop trigger if exists reviews_set_updated_at on public.reviews;
create trigger reviews_set_updated_at
before update on public.reviews
for each row execute function public.set_updated_at();

alter table public.reviews enable row level security;

drop policy if exists reviews_auth_select on public.reviews;
create policy reviews_auth_select on public.reviews
  for select to authenticated
  using (true);

drop policy if exists reviews_buyer_insert on public.reviews;
create policy reviews_buyer_insert on public.reviews
  for insert to authenticated
  with check (buyer_user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. claims (disputes + warranty "Fault returned")
-- ---------------------------------------------------------------------------
create table if not exists public.claims (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references public.requests (id) on delete set null,
  booking_id uuid references public.bookings (id) on delete set null,
  inspection_booking_id uuid references public.inspection_bookings (id) on delete set null,
  buyer_user_id uuid not null references public.profiles (id) on delete cascade,
  vendor_profile_id uuid references public.vendor_profiles (id) on delete set null,
  kind text not null default 'dispute'
    check (kind in ('dispute', 'warranty_fault_returned', 'no_show', 'quality')),
  status text not null default 'open'
    check (status in ('open', 'under_review', 'resolved', 'closed')),
  summary text not null check (char_length(btrim(summary)) between 10 and 2000),
  evidence_paths text[] not null default '{}',
  resolution_note text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists claims_buyer_idx
  on public.claims (buyer_user_id, created_at desc);
create index if not exists claims_status_idx
  on public.claims (status, created_at desc);

drop trigger if exists claims_set_updated_at on public.claims;
create trigger claims_set_updated_at
before update on public.claims
for each row execute function public.set_updated_at();

alter table public.claims enable row level security;

drop policy if exists claims_participant_select on public.claims;
create policy claims_participant_select on public.claims
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = claims.vendor_profile_id
        and vp.user_id = auth.uid()
    )
  );

drop policy if exists claims_buyer_insert on public.claims;
create policy claims_buyer_insert on public.claims
  for insert to authenticated
  with check (buyer_user_id = auth.uid() and status = 'open');

drop policy if exists claims_admin_update on public.claims;
create policy claims_admin_update on public.claims
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- 5. support_tickets (Help & Support contact form -> Admin)
-- ---------------------------------------------------------------------------
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  category text not null default 'general'
    check (category in ('general', 'request', 'payment', 'vendor', 'account')),
  subject text not null check (char_length(btrim(subject)) between 3 and 160),
  message text not null check (char_length(btrim(message)) between 10 and 2000),
  status text not null default 'open'
    check (status in ('open', 'in_progress', 'resolved', 'closed')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists support_tickets_user_idx
  on public.support_tickets (user_id, created_at desc);
create index if not exists support_tickets_status_idx
  on public.support_tickets (status, created_at desc);

drop trigger if exists support_tickets_set_updated_at on public.support_tickets;
create trigger support_tickets_set_updated_at
before update on public.support_tickets
for each row execute function public.set_updated_at();

alter table public.support_tickets enable row level security;

drop policy if exists support_tickets_owner_select on public.support_tickets;
create policy support_tickets_owner_select on public.support_tickets
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists support_tickets_owner_insert on public.support_tickets;
create policy support_tickets_owner_insert on public.support_tickets
  for insert to authenticated
  with check (user_id = auth.uid() and status = 'open');

drop policy if exists support_tickets_admin_update on public.support_tickets;
create policy support_tickets_admin_update on public.support_tickets
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- 6. Buyer RPCs
-- ---------------------------------------------------------------------------

-- Create a live request + mission atomically so it appears in /app and Admin /requests.
create or replace function public.buyer_create_request(
  p_category_slug text,
  p_area_slug text,
  p_need_payload jsonb default '{}'::jsonb,
  p_budget_min_minor integer default null,
  p_budget_max_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ref text;
  v_request_id uuid;
  v_mission_id uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_category_slug, ''))) = 0 then
    raise exception 'category_required' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_area_slug, ''))) = 0 then
    raise exception 'area_required' using errcode = '22023';
  end if;

  v_ref := 'ASK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.requests (
    buyer_user_id,
    category_slug,
    area_slug,
    need_payload,
    budget_min_minor,
    budget_max_minor,
    currency,
    status,
    request_source,
    request_ref
  )
  values (
    v_uid,
    btrim(p_category_slug),
    btrim(p_area_slug),
    coalesce(p_need_payload, '{}'::jsonb),
    p_budget_min_minor,
    p_budget_max_minor,
    'NGN',
    'active',
    'web',
    v_ref
  )
  returning id into v_request_id;

  insert into public.missions (request_id, status, expires_at)
  values (v_request_id, 'SEARCHING', timezone('utc', now()) + interval '48 hours')
  returning id into v_mission_id;

  return jsonb_build_object(
    'request_id', v_request_id,
    'mission_id', v_mission_id,
    'request_ref', v_ref
  );
end;
$$;

revoke all on function public.buyer_create_request(text, text, jsonb, integer, integer) from public, anon;
grant execute on function public.buyer_create_request(text, text, jsonb, integer, integer) to authenticated;

-- Cancel a buyer's own request before it is booked.
create or replace function public.buyer_cancel_request(
  p_request_id uuid,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests;
  v_mission public.missions;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_req from public.requests where id = p_request_id and buyer_user_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_req.status in ('cancelled', 'closed') then
    raise exception 'already_closed' using errcode = '22023';
  end if;

  select * into v_mission from public.missions where request_id = p_request_id;
  if found and v_mission.status = 'BOOKED' then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  update public.requests
     set status = 'cancelled',
         need_payload = need_payload || jsonb_build_object('cancel_reason', left(btrim(coalesce(p_reason, '')), 300))
   where id = p_request_id;

  if found then
    update public.missions
       set status = 'CANCELLED',
           state_entered_at = timezone('utc', now())
     where id = v_mission.id;
  end if;

  return jsonb_build_object('request_id', p_request_id, 'status', 'cancelled');
end;
$$;

revoke all on function public.buyer_cancel_request(uuid, text) from public, anon;
grant execute on function public.buyer_cancel_request(uuid, text) to authenticated;

-- Accept a pending offer on the buyer's own mission and create a booking awaiting payment.
create or replace function public.buyer_accept_offer(p_offer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_offer public.offers;
  v_mission public.missions;
  v_req public.requests;
  v_booking_id uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_offer from public.offers where id = p_offer_id;
  if not found then
    raise exception 'offer_not_found' using errcode = 'P0002';
  end if;
  if v_offer.status <> 'pending' then
    raise exception 'offer_not_pending' using errcode = '22023';
  end if;

  select * into v_mission from public.missions where id = v_offer.mission_id;
  select * into v_req from public.requests where id = v_mission.request_id;
  if not found or v_req.buyer_user_id <> v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  update public.offers set status = 'accepted' where id = p_offer_id;
  update public.offers
     set status = 'declined'
   where mission_id = v_offer.mission_id
     and id <> p_offer_id
     and status = 'pending';

  insert into public.bookings (
    mission_id,
    offer_id,
    buyer_user_id,
    vendor_profile_id,
    vendor_user_id,
    status,
    total_minor,
    currency
  )
  values (
    v_offer.mission_id,
    v_offer.id,
    v_uid,
    v_offer.vendor_profile_id,
    v_offer.vendor_user_id,
    'awaiting_payment',
    v_offer.amount_minor,
    v_offer.currency
  )
  returning id into v_booking_id;

  update public.missions
     set status = 'BOOKED',
         state_entered_at = timezone('utc', now())
   where id = v_offer.mission_id;

  return jsonb_build_object(
    'booking_id', v_booking_id,
    'offer_id', p_offer_id,
    'total_minor', v_offer.amount_minor,
    'currency', v_offer.currency
  );
end;
$$;

revoke all on function public.buyer_accept_offer(uuid) from public, anon;
grant execute on function public.buyer_accept_offer(uuid) to authenticated;

-- Buyer confirms a paid booking is completed ("Job done").
create or replace function public.buyer_confirm_job_done(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_booking
    from public.bookings
   where id = p_booking_id
     and buyer_user_id = v_uid;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.status <> 'paid' then
    raise exception 'booking_not_paid' using errcode = '22023';
  end if;

  update public.bookings
     set status = 'completed'
   where id = p_booking_id;

  return jsonb_build_object('booking_id', p_booking_id, 'status', 'completed');
end;
$$;

revoke all on function public.buyer_confirm_job_done(uuid) from public, anon;
grant execute on function public.buyer_confirm_job_done(uuid) to authenticated;

-- Read the signed-in buyer's live requests with mission status, offers, and booking summary.
create or replace function public.buyer_list_requests()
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
            'message', o.message,
            'status', o.status::text,
            'rank_reason', o.rank_reason,
            'created_at', o.created_at
          ) order by o.rank_score desc nulls last, o.created_at asc)
          from public.offers o
          join public.vendor_profiles vp on vp.id = o.vendor_profile_id
          where o.mission_id = m.id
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
    where r.buyer_user_id = v_uid
  ) sub;

  return v_rows;
end;
$$;

revoke all on function public.buyer_list_requests() from public, anon;
grant execute on function public.buyer_list_requests() to authenticated;
