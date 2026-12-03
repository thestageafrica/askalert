-- Prompt 63: inspection bookings. Archive by status, never delete.
-- The visit fee is paid before the visit is confirmed. Job payment is a later row in split.

create table if not exists public.inspection_bookings (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references public.requests (id) on delete set null,
  buyer_user_id uuid references public.profiles (id) on delete set null,
  vendor_profile_id uuid references public.vendor_profiles (id) on delete set null,
  service_slug text not null,
  state text not null default 'INSPECTION_REQUESTED',
  fee_minor integer not null check (fee_minor >= 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  check_in_code text,
  quote jsonb,
  split jsonb,
  warranty_remedy text,
  applied_event_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint inspection_bookings_state_check check (
    state in (
      'INSPECTION_REQUESTED',
      'ACCEPTED',
      'SCHEDULED',
      'FEE_PAID',
      'ARRIVED',
      'QUOTE_SUBMITTED',
      'QUOTE_APPROVED',
      'JOB_PAID',
      'IN_PROGRESS',
      'COMPLETED',
      'WARRANTY',
      'CLOSED',
      'DECLINED',
      'EXPIRED',
      'VENDOR_NO_SHOW',
      'BUYER_NO_SHOW',
      'CANCELLED'
    )
  ),
  constraint inspection_bookings_code_check check (
    check_in_code is null or check_in_code ~ '^[0-9]{4}$'
  )
);

create index if not exists inspection_bookings_buyer_idx
  on public.inspection_bookings (buyer_user_id);
create index if not exists inspection_bookings_vendor_idx
  on public.inspection_bookings (vendor_profile_id);
create index if not exists inspection_bookings_state_idx
  on public.inspection_bookings (state);

drop trigger if exists inspection_bookings_set_updated_at on public.inspection_bookings;
create trigger inspection_bookings_set_updated_at
before update on public.inspection_bookings
for each row execute function public.set_updated_at();

create table if not exists public.inspection_events (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.inspection_bookings (id) on delete cascade,
  event_id text not null,
  event_type text not null,
  from_state text,
  to_state text not null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint inspection_events_unique unique (booking_id, event_id)
);

alter table public.inspection_bookings enable row level security;
alter table public.inspection_events enable row level security;

drop policy if exists inspection_bookings_participant_read on public.inspection_bookings;
create policy inspection_bookings_participant_read on public.inspection_bookings
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vendor
      where vendor.id = inspection_bookings.vendor_profile_id
        and vendor.user_id = auth.uid()
    )
  );

drop policy if exists inspection_bookings_buyer_write on public.inspection_bookings;
create policy inspection_bookings_buyer_write on public.inspection_bookings
  for insert to authenticated
  with check (buyer_user_id = auth.uid() or public.is_admin());

drop policy if exists inspection_bookings_participant_update on public.inspection_bookings;
create policy inspection_bookings_participant_update on public.inspection_bookings
  for update to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vendor
      where vendor.id = inspection_bookings.vendor_profile_id
        and vendor.user_id = auth.uid()
    )
  )
  with check (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vendor
      where vendor.id = inspection_bookings.vendor_profile_id
        and vendor.user_id = auth.uid()
    )
  );

drop policy if exists inspection_events_read on public.inspection_events;
create policy inspection_events_read on public.inspection_events
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.inspection_bookings booking
      where booking.id = inspection_events.booking_id
        and (
          booking.buyer_user_id = auth.uid()
          or exists (
            select 1 from public.vendor_profiles vendor
            where vendor.id = booking.vendor_profile_id
              and vendor.user_id = auth.uid()
          )
        )
    )
  );

grant select, insert, update on table public.inspection_bookings to authenticated, service_role;
grant select, insert on table public.inspection_events to authenticated, service_role;
