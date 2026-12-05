-- Prompt 88: money lifecycle — payment_events, ledger, invoices, refunds, payouts,
-- DIRECT_SPLIT initiate/confirm, sandbox path, vendor mark-completed, admin lists.
-- Down: supabase/rollbacks/20260381000001_money_lifecycle_p88.down.sql

-- ---------------------------------------------------------------------------
-- 1. Extend payments + vendor subaccount
-- ---------------------------------------------------------------------------
alter table public.payments
  add column if not exists mode text not null default 'DIRECT_SPLIT'
    check (mode in ('DIRECT_SPLIT')),
  add column if not exists tx_ref text,
  add column if not exists idempotency_key text,
  add column if not exists split jsonb not null default '{}'::jsonb,
  add column if not exists checkout_url text,
  add column if not exists verified_at timestamptz,
  add column if not exists failed_reason text;

create unique index if not exists payments_tx_ref_uidx
  on public.payments (tx_ref) where tx_ref is not null;
create unique index if not exists payments_idempotency_uidx
  on public.payments (idempotency_key) where idempotency_key is not null;

alter table public.vendor_profiles
  add column if not exists flutterwave_subaccount_id text;

alter table public.bookings
  add column if not exists warranty_starts_at timestamptz,
  add column if not exists warranty_ends_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists completed_by text
    check (completed_by is null or completed_by in ('buyer', 'vendor', 'system'));

alter table public.claims
  add column if not exists outcome text
    check (outcome is null or outcome in (
      'vendor_refund', 'goodwill_credit', 'reputation_action', 'no_action', 'closed_other'
    )),
  add column if not exists outcome_amount_minor integer,
  add column if not exists resolved_by uuid references public.profiles (id) on delete set null,
  add column if not exists resolved_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. payment_provider_settings (replaces admin localStorage)
-- ---------------------------------------------------------------------------
create table if not exists public.payment_provider_settings (
  id text primary key default 'default',
  sandbox boolean not null default true,
  mode text not null default 'DIRECT_SPLIT' check (mode in ('DIRECT_SPLIT')),
  commission_pct numeric(5, 2) not null default 10
    check (commission_pct >= 0 and commission_pct <= 100),
  processing_fee_minor integer not null default 0 check (processing_fee_minor >= 0),
  fee_bearer text not null default 'platform' check (fee_bearer in ('platform', 'vendor')),
  staged_strategies_enabled boolean not null default false,
  flutterwave_hold_confirmed boolean not null default false,
  legal_opinion_on_file boolean not null default false,
  redirect_base_url text not null default 'https://askalert.ng',
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid references public.profiles (id) on delete set null
);

insert into public.payment_provider_settings (id)
values ('default')
on conflict (id) do nothing;

alter table public.payment_provider_settings enable row level security;

drop policy if exists payment_provider_settings_admin on public.payment_provider_settings;
create policy payment_provider_settings_admin on public.payment_provider_settings
  for all to authenticated
  using (public.has_admin_role(array['admin_super', 'admin_operations']))
  with check (public.has_admin_role(array['admin_super', 'admin_operations']));

drop policy if exists payment_provider_settings_admin_read on public.payment_provider_settings;
create policy payment_provider_settings_admin_read on public.payment_provider_settings
  for select to authenticated
  using (public.is_admin());

grant select on public.payment_provider_settings to authenticated;
grant select, insert, update on public.payment_provider_settings to service_role;

-- ---------------------------------------------------------------------------
-- 3. payment_events (idempotent by provider + provider_event_id)
-- ---------------------------------------------------------------------------
create table if not exists public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'flutterwave',
  provider_event_id text not null,
  event_type text not null,
  payment_id uuid references public.payments (id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'received'
    check (status in ('received', 'applied', 'ignored', 'failed')),
  error text,
  created_at timestamptz not null default timezone('utc', now()),
  applied_at timestamptz,
  unique (provider, provider_event_id)
);

create index if not exists payment_events_payment_idx
  on public.payment_events (payment_id, created_at desc);

alter table public.payment_events enable row level security;

drop policy if exists payment_events_admin_select on public.payment_events;
create policy payment_events_admin_select on public.payment_events
  for select to authenticated using (public.is_admin());

drop policy if exists payment_events_service on public.payment_events;
create policy payment_events_service on public.payment_events
  for all to service_role using (true) with check (true);

grant select on public.payment_events to authenticated;
grant select, insert, update, delete on public.payment_events to service_role;

-- ---------------------------------------------------------------------------
-- 4. ledger_entries
-- ---------------------------------------------------------------------------
create table if not exists public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid references public.payments (id) on delete set null,
  payout_id uuid,
  refund_id uuid,
  booking_id uuid references public.bookings (id) on delete set null,
  account text not null,
  direction text not null check (direction in ('debit', 'credit')),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  memo text not null default '',
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists ledger_entries_payment_idx
  on public.ledger_entries (payment_id, created_at);
create index if not exists ledger_entries_booking_idx
  on public.ledger_entries (booking_id, created_at);

alter table public.ledger_entries enable row level security;

drop policy if exists ledger_entries_admin_select on public.ledger_entries;
create policy ledger_entries_admin_select on public.ledger_entries
  for select to authenticated using (public.is_admin());

drop policy if exists ledger_entries_service on public.ledger_entries;
create policy ledger_entries_service on public.ledger_entries
  for all to service_role using (true) with check (true);

grant select on public.ledger_entries to authenticated;
grant select, insert, update, delete on public.ledger_entries to service_role;

-- ---------------------------------------------------------------------------
-- 5. refunds
-- ---------------------------------------------------------------------------
create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete cascade,
  claim_id uuid references public.claims (id) on delete set null,
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  kind text not null default 'full'
    check (kind in ('full', 'partial', 'goodwill_credit')),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'succeeded', 'failed')),
  provider_ref text,
  reason text not null default '',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists refunds_set_updated_at on public.refunds;
create trigger refunds_set_updated_at
before update on public.refunds
for each row execute function public.set_updated_at();

alter table public.refunds enable row level security;

drop policy if exists refunds_admin_select on public.refunds;
create policy refunds_admin_select on public.refunds
  for select to authenticated using (public.is_admin());

drop policy if exists refunds_buyer_select on public.refunds;
create policy refunds_buyer_select on public.refunds
  for select to authenticated
  using (
    exists (
      select 1 from public.payments p
      where p.id = refunds.payment_id and p.buyer_user_id = auth.uid()
    )
  );

drop policy if exists refunds_service on public.refunds;
create policy refunds_service on public.refunds
  for all to service_role using (true) with check (true);

grant select on public.refunds to authenticated;
grant select, insert, update, delete on public.refunds to service_role;

-- ---------------------------------------------------------------------------
-- 6. payouts
-- ---------------------------------------------------------------------------
create table if not exists public.payouts (
  id uuid primary key default gen_random_uuid(),
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  payment_id uuid references public.payments (id) on delete set null,
  booking_id uuid references public.bookings (id) on delete set null,
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'paid', 'failed')),
  provider_ref text,
  flutterwave_subaccount_id text,
  failure_reason text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  paid_at timestamptz
);

drop trigger if exists payouts_set_updated_at on public.payouts;
create trigger payouts_set_updated_at
before update on public.payouts
for each row execute function public.set_updated_at();

create index if not exists payouts_vendor_idx
  on public.payouts (vendor_profile_id, created_at desc);
create index if not exists payouts_status_idx
  on public.payouts (status, created_at desc);

alter table public.payouts enable row level security;

drop policy if exists payouts_vendor_select on public.payouts;
create policy payouts_vendor_select on public.payouts
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = payouts.vendor_profile_id and vp.user_id = auth.uid()
    )
  );

drop policy if exists payouts_service on public.payouts;
create policy payouts_service on public.payouts
  for all to service_role using (true) with check (true);

grant select on public.payouts to authenticated;
grant select, insert, update, delete on public.payouts to service_role;

alter table public.ledger_entries
  drop constraint if exists ledger_entries_payout_id_fkey;
alter table public.ledger_entries
  add constraint ledger_entries_payout_id_fkey
  foreign key (payout_id) references public.payouts (id) on delete set null;

alter table public.ledger_entries
  drop constraint if exists ledger_entries_refund_id_fkey;
alter table public.ledger_entries
  add constraint ledger_entries_refund_id_fkey
  foreign key (refund_id) references public.refunds (id) on delete set null;

-- ---------------------------------------------------------------------------
-- 7. invoices (numbered)
-- ---------------------------------------------------------------------------
create sequence if not exists public.invoice_number_seq start 1001;

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  payment_id uuid references public.payments (id) on delete set null,
  booking_id uuid references public.bookings (id) on delete set null,
  buyer_user_id uuid references public.profiles (id) on delete set null,
  vendor_profile_id uuid references public.vendor_profiles (id) on delete set null,
  kind text not null default 'payment'
    check (kind in ('payment', 'booking')),
  lines jsonb not null default '[]'::jsonb,
  total_minor integer not null check (total_minor >= 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists invoices_buyer_idx
  on public.invoices (buyer_user_id, created_at desc);
create index if not exists invoices_payment_idx
  on public.invoices (payment_id);

alter table public.invoices enable row level security;

drop policy if exists invoices_participant_select on public.invoices;
create policy invoices_participant_select on public.invoices
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = invoices.vendor_profile_id and vp.user_id = auth.uid()
    )
  );

drop policy if exists invoices_service on public.invoices;
create policy invoices_service on public.invoices
  for all to service_role using (true) with check (true);

grant select on public.invoices to authenticated;
grant select, insert, update, delete on public.invoices to service_role;

-- ---------------------------------------------------------------------------
-- 8. Split helper (mirrors packages/payments buildDirectSplitCheckout maths)
-- ---------------------------------------------------------------------------
create or replace function public.money_direct_split(
  p_total_minor integer,
  p_commission_pct numeric,
  p_processing_fee_minor integer,
  p_fee_bearer text
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_commission integer;
  v_vendor_fee integer;
  v_vendor_share integer;
begin
  if p_total_minor is null or p_total_minor <= 0 then
    raise exception 'invalid_total' using errcode = '22023';
  end if;
  v_commission := floor(p_total_minor * p_commission_pct / 100.0)::integer;
  v_vendor_fee := case when p_fee_bearer = 'vendor' then coalesce(p_processing_fee_minor, 0) else 0 end;
  v_vendor_share := p_total_minor - v_commission - v_vendor_fee;
  if v_vendor_share < 0 then
    raise exception 'split_negative' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'totalMinor', p_total_minor,
    'commissionMinor', v_commission,
    'vendorShareMinor', v_vendor_share,
    'processingFeeMinor', coalesce(p_processing_fee_minor, 0),
    'feeBearer', coalesce(p_fee_bearer, 'platform'),
    'commissionPct', p_commission_pct
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Confirm payment (verify-before-paid). Idempotent on already-paid.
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
  v_split jsonb;
  v_vendor_share integer;
  v_commission integer;
  v_invoice_id uuid;
  v_invoice_no text;
  v_payout_id uuid;
  v_booking public.bookings;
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
      p_event_type,
      p_payment_id,
      jsonb_build_object('provider_ref', p_provider_ref),
      'applied',
      timezone('utc', now())
    )
    on conflict (provider, provider_event_id) do nothing
    returning id into v_event_id;

    if v_event_id is null then
      -- Already applied this provider event.
      return jsonb_build_object(
        'ok', true,
        'idempotent', true,
        'payment_id', p_payment_id,
        'status', v_pay.status
      );
    end if;
  end if;

  if v_pay.status = 'paid' then
    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'payment_id', p_payment_id,
      'status', 'paid',
      'booking_id', v_pay.booking_id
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

  -- Ledger: buyer paid total; platform commission; vendor share.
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
    update public.inspection_bookings
       set state = case
             when state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED') then 'FEE_PAID'
             else state
           end,
           updated_at = timezone('utc', now())
     where id = v_pay.inspection_booking_id;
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
      jsonb_build_object('label', 'Job total', 'amountMinor', v_pay.amount_minor),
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
      jsonb_build_object('payment_id', p_payment_id, 'booking_id', v_pay.booking_id)
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'payment_id', p_payment_id,
    'status', 'paid',
    'booking_id', v_pay.booking_id,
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
-- 10. Initiate booking payment (buyer). Sandbox returns confirmable payment.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_initiate_booking_payment(
  p_booking_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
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

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found or v_booking.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.status <> 'awaiting_payment' then
    raise exception 'booking_not_awaiting_payment' using errcode = '22023';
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
        'idempotent', true
      );
    end if;
  end if;

  -- Reuse open pending payment for this booking.
  select * into v_existing
    from public.payments
   where booking_id = p_booking_id
     and purpose = 'booking'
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
      'idempotent', true
    );
  end if;

  select flutterwave_subaccount_id into v_subaccount
    from public.vendor_profiles where id = v_booking.vendor_profile_id;

  if not v_settings.sandbox and (v_subaccount is null or v_subaccount !~* '^RS_') then
    raise exception 'vendor_subaccount_missing' using errcode = '22023';
  end if;

  v_split := public.money_direct_split(
    v_booking.total_minor,
    v_settings.commission_pct,
    v_settings.processing_fee_minor,
    v_settings.fee_bearer
  );
  v_split := v_split || jsonb_build_object(
    'vendorSubaccountId', coalesce(v_subaccount, 'sandbox'),
    'mode', 'DIRECT_SPLIT'
  );

  v_tx_ref := 'aa_bk_' || replace(p_booking_id::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payments (
    booking_id, buyer_user_id, vendor_profile_id, provider, provider_ref,
    purpose, amount_minor, currency, status, description, mode, tx_ref,
    idempotency_key, split, meta
  ) values (
    p_booking_id,
    v_uid,
    v_booking.vendor_profile_id,
    case when v_settings.sandbox then 'sandbox' else 'flutterwave' end,
    null,
    'booking',
    v_booking.total_minor,
    v_booking.currency,
    'pending',
    'Booking payment',
    'DIRECT_SPLIT',
    v_tx_ref,
    v_key,
    v_split,
    jsonb_build_object('sandbox', v_settings.sandbox)
  )
  returning id into v_payment_id;

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'tx_ref', v_tx_ref,
    'status', 'pending',
    'amount_minor', v_booking.total_minor,
    'currency', v_booking.currency,
    'sandbox', v_settings.sandbox,
    'checkout_url', null,
    'split', v_split,
    'redirect_url', rtrim(v_settings.redirect_base_url, '/') || '/app/payment/return/?payment=' || v_payment_id::text
  );
end;
$$;

revoke all on function public.buyer_initiate_booking_payment(uuid, text) from public, anon;
grant execute on function public.buyer_initiate_booking_payment(uuid, text) to authenticated;

-- Buyer completes sandbox checkout (never marks paid from raw browser flags alone —
-- this RPC is the server verification for sandbox).
create or replace function public.buyer_sandbox_complete_payment(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pay public.payments;
  v_settings public.payment_provider_settings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_settings from public.payment_provider_settings where id = 'default';
  if not coalesce(v_settings.sandbox, false) then
    raise exception 'sandbox_disabled' using errcode = '22023';
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found or v_pay.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_pay.provider <> 'sandbox' then
    raise exception 'not_sandbox_payment' using errcode = '22023';
  end if;

  return public.service_confirm_payment_verified(
    p_payment_id,
    'sandbox_' || p_payment_id::text,
    'sandbox:' || p_payment_id::text,
    'sandbox.completed'
  );
end;
$$;

revoke all on function public.buyer_sandbox_complete_payment(uuid) from public, anon;
grant execute on function public.buyer_sandbox_complete_payment(uuid) to authenticated;

-- Service apply from Flutterwave webhook (after Edge verified the charge).
create or replace function public.service_apply_flutterwave_charge(
  p_tx_ref text,
  p_provider_ref text,
  p_provider_event_id text,
  p_amount_minor integer,
  p_currency text default 'NGN'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.payments;
begin
  select * into v_pay from public.payments where tx_ref = p_tx_ref for update;
  if not found then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payload, status, error
    ) values (
      'flutterwave', p_provider_event_id, 'charge.completed',
      jsonb_build_object('tx_ref', p_tx_ref, 'provider_ref', p_provider_ref),
      'ignored', 'payment_not_found'
    )
    on conflict (provider, provider_event_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'payment_not_found');
  end if;

  if p_amount_minor is distinct from v_pay.amount_minor or upper(coalesce(p_currency, 'NGN')) <> v_pay.currency then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payment_id, payload, status, error
    ) values (
      'flutterwave', p_provider_event_id, 'charge.completed', v_pay.id,
      jsonb_build_object('tx_ref', p_tx_ref, 'amount_minor', p_amount_minor, 'currency', p_currency),
      'failed', 'amount_mismatch'
    )
    on conflict (provider, provider_event_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;

  return public.service_confirm_payment_verified(
    v_pay.id, p_provider_ref, p_provider_event_id, 'charge.completed'
  );
end;
$$;

revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 11. Accept quote → initiate payment helper for checkout
-- ---------------------------------------------------------------------------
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
  v_pay jsonb;
begin
  v_accept := public.buyer_accept_quote(p_quote_id);
  v_booking_id := (v_accept->>'booking_id')::uuid;
  if v_booking_id is null then
    -- Inspection path: no booking payment yet.
    return v_accept || jsonb_build_object('payment', null);
  end if;
  v_pay := public.buyer_initiate_booking_payment(v_booking_id, p_idempotency_key);
  return v_accept || jsonb_build_object('payment', v_pay);
end;
$$;

revoke all on function public.buyer_checkout_quote(uuid, text) from public, anon;
grant execute on function public.buyer_checkout_quote(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Vendor mark completed + buyer job done warranty window
-- ---------------------------------------------------------------------------
create or replace function public.vendor_mark_booking_completed(p_booking_id uuid)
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
     set status = 'completed',
         completed_at = timezone('utc', now()),
         completed_by = 'vendor',
         warranty_starts_at = timezone('utc', now()),
         warranty_ends_at = timezone('utc', now()) + interval '7 days',
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    v_booking.buyer_user_id::text,
    'reminder',
    'Job marked completed',
    'Confirm the job is done and leave a quick review.',
    '/app/',
    jsonb_build_object('booking_id', p_booking_id)
  );

  return jsonb_build_object(
    'booking_id', p_booking_id,
    'status', 'completed',
    'warranty_ends_at', timezone('utc', now()) + interval '7 days'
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

  update public.bookings
     set status = 'completed',
         completed_at = coalesce(completed_at, timezone('utc', now())),
         completed_by = coalesce(completed_by, 'buyer'),
         warranty_starts_at = coalesce(warranty_starts_at, timezone('utc', now())),
         warranty_ends_at = coalesce(warranty_ends_at, timezone('utc', now()) + interval '7 days'),
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  return jsonb_build_object(
    'booking_id', p_booking_id,
    'status', 'completed',
    'warranty_ends_at', coalesce(
      (select warranty_ends_at from public.bookings where id = p_booking_id),
      timezone('utc', now()) + interval '7 days'
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 13. Admin claims resolve + lists + provider settings
-- ---------------------------------------------------------------------------
create or replace function public.admin_resolve_claim(
  p_claim_id uuid,
  p_outcome text,
  p_note text default '',
  p_amount_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim public.claims;
  v_pay public.payments;
  v_refund_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_outcome not in ('vendor_refund', 'goodwill_credit', 'reputation_action', 'no_action', 'closed_other') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;

  select * into v_claim from public.claims where id = p_claim_id for update;
  if not found then
    raise exception 'claim_not_found' using errcode = 'P0002';
  end if;

  update public.claims
     set status = 'resolved',
         outcome = p_outcome,
         outcome_amount_minor = p_amount_minor,
         resolution_note = coalesce(nullif(trim(p_note), ''), resolution_note),
         resolved_by = auth.uid(),
         resolved_at = timezone('utc', now()),
         updated_at = timezone('utc', now())
   where id = p_claim_id;

  if p_outcome in ('vendor_refund', 'goodwill_credit') and coalesce(p_amount_minor, 0) > 0 then
    select * into v_pay
      from public.payments
     where booking_id = v_claim.booking_id
       and status = 'paid'
     order by paid_at desc nulls last
     limit 1;

    if found then
      insert into public.refunds (
        payment_id, claim_id, amount_minor, currency, kind, status, reason, created_by
      ) values (
        v_pay.id,
        p_claim_id,
        p_amount_minor,
        v_pay.currency,
        case when p_outcome = 'goodwill_credit' then 'goodwill_credit' else 'partial' end,
        'pending',
        coalesce(nullif(trim(p_note), ''), p_outcome),
        auth.uid()
      )
      returning id into v_refund_id;

      insert into public.ledger_entries (
        payment_id, refund_id, booking_id, account, direction, amount_minor, currency, memo
      ) values (
        v_pay.id, v_refund_id, v_claim.booking_id,
        case when p_outcome = 'goodwill_credit' then 'goodwill_credit' else 'refunds' end,
        'debit', p_amount_minor, v_pay.currency, p_outcome
      );
    end if;
  end if;

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    v_claim.buyer_user_id::text,
    'payment_issue',
    'Claim update',
    'There is an update on your claim.',
    '/app/claims/',
    jsonb_build_object('claim_id', p_claim_id, 'outcome', p_outcome)
  );

  return jsonb_build_object(
    'ok', true,
    'claim_id', p_claim_id,
    'outcome', p_outcome,
    'refund_id', v_refund_id
  );
end;
$$;

revoke all on function public.admin_resolve_claim(uuid, text, text, integer) from public, anon;
grant execute on function public.admin_resolve_claim(uuid, text, text, integer) to authenticated;

create or replace function public.admin_list_payments(
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
  v_total integer;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_total
    from public.payments p
   where p_status is null or p.status = p_status;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
    into v_rows
    from (
      select p.id, p.purpose, p.status, p.amount_minor, p.currency, p.provider,
             p.tx_ref, p.provider_ref, p.mode, p.booking_id, p.buyer_user_id,
             p.vendor_profile_id, p.paid_at, p.created_at, p.failed_reason,
             p.split
        from public.payments p
       where p_status is null or p.status = p_status
       order by p.created_at desc
       limit greatest(1, least(coalesce(p_limit, 50), 200))
       offset greatest(0, coalesce(p_offset, 0))
    ) x;

  return jsonb_build_object('rows', v_rows, 'total', v_total);
end;
$$;

revoke all on function public.admin_list_payments(text, integer, integer) from public, anon;
grant execute on function public.admin_list_payments(text, integer, integer) to authenticated;

create or replace function public.admin_list_payouts(
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
  v_total integer;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_total
    from public.payouts p
   where p_status is null or p.status = p_status;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
    into v_rows
    from (
      select p.id, p.vendor_profile_id, p.payment_id, p.booking_id,
             p.amount_minor, p.currency, p.status, p.provider_ref,
             p.flutterwave_subaccount_id, p.failure_reason,
             p.created_at, p.paid_at
        from public.payouts p
       where p_status is null or p.status = p_status
       order by p.created_at desc
       limit greatest(1, least(coalesce(p_limit, 50), 200))
       offset greatest(0, coalesce(p_offset, 0))
    ) x;

  return jsonb_build_object('rows', v_rows, 'total', v_total);
end;
$$;

revoke all on function public.admin_list_payouts(text, integer, integer) from public, anon;
grant execute on function public.admin_list_payouts(text, integer, integer) to authenticated;

create or replace function public.admin_list_claims(
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
  v_total integer;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_total
    from public.claims c
   where p_status is null or c.status = p_status;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
    into v_rows
    from (
      select c.id, c.kind, c.status, c.summary, c.outcome, c.outcome_amount_minor,
             c.booking_id, c.buyer_user_id, c.vendor_profile_id,
             c.created_at, c.resolved_at, c.resolution_note
        from public.claims c
       where p_status is null or c.status = p_status
       order by c.created_at desc
       limit greatest(1, least(coalesce(p_limit, 50), 200))
       offset greatest(0, coalesce(p_offset, 0))
    ) x;

  return jsonb_build_object('rows', v_rows, 'total', v_total);
end;
$$;

revoke all on function public.admin_list_claims(text, integer, integer) from public, anon;
grant execute on function public.admin_list_claims(text, integer, integer) to authenticated;

create or replace function public.admin_get_payment_provider_settings()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.payment_provider_settings;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_row from public.payment_provider_settings where id = 'default';
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.admin_get_payment_provider_settings() from public, anon;
grant execute on function public.admin_get_payment_provider_settings() to authenticated;

create or replace function public.admin_save_payment_provider_settings(p_patch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.payment_provider_settings;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  update public.payment_provider_settings
     set sandbox = coalesce((p_patch->>'sandbox')::boolean, sandbox),
         commission_pct = coalesce((p_patch->>'commission_pct')::numeric, commission_pct),
         processing_fee_minor = coalesce((p_patch->>'processing_fee_minor')::integer, processing_fee_minor),
         fee_bearer = coalesce(p_patch->>'fee_bearer', fee_bearer),
         staged_strategies_enabled = coalesce((p_patch->>'staged_strategies_enabled')::boolean, staged_strategies_enabled),
         flutterwave_hold_confirmed = coalesce((p_patch->>'flutterwave_hold_confirmed')::boolean, flutterwave_hold_confirmed),
         legal_opinion_on_file = coalesce((p_patch->>'legal_opinion_on_file')::boolean, legal_opinion_on_file),
         redirect_base_url = coalesce(nullif(p_patch->>'redirect_base_url', ''), redirect_base_url),
         updated_at = timezone('utc', now()),
         updated_by = auth.uid()
   where id = 'default'
   returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.admin_save_payment_provider_settings(jsonb) from public, anon;
grant execute on function public.admin_save_payment_provider_settings(jsonb) to authenticated;

-- Store Flutterwave subaccount after approval (service or admin).
create or replace function public.service_set_vendor_subaccount(
  p_vendor_profile_id uuid,
  p_subaccount_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_subaccount_id is null or p_subaccount_id !~* '^RS_' then
    raise exception 'invalid_subaccount' using errcode = '22023';
  end if;
  update public.vendor_profiles
     set flutterwave_subaccount_id = p_subaccount_id,
         updated_at = timezone('utc', now())
   where id = p_vendor_profile_id;
  if not found then
    raise exception 'vendor_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true, 'flutterwave_subaccount_id', p_subaccount_id);
end;
$$;

revoke all on function public.service_set_vendor_subaccount(uuid, text) from public, anon, authenticated;
grant execute on function public.service_set_vendor_subaccount(uuid, text) to service_role;

create or replace function public.admin_set_vendor_subaccount(
  p_vendor_profile_id uuid,
  p_subaccount_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.service_set_vendor_subaccount(p_vendor_profile_id, p_subaccount_id);
end;
$$;

revoke all on function public.admin_set_vendor_subaccount(uuid, text) from public, anon;
grant execute on function public.admin_set_vendor_subaccount(uuid, text) to authenticated;

-- Buyer invoice detail
create or replace function public.buyer_get_invoice(p_invoice_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.invoices;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_inv from public.invoices where id = p_invoice_id;
  if not found then
    raise exception 'invoice_not_found' using errcode = 'P0002';
  end if;
  if v_inv.buyer_user_id is distinct from v_uid and not public.is_admin() then
    if not exists (
      select 1 from public.vendor_profiles vp
      where vp.id = v_inv.vendor_profile_id and vp.user_id = v_uid
    ) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
  end if;
  return to_jsonb(v_inv);
end;
$$;

revoke all on function public.buyer_get_invoice(uuid) from public, anon;
grant execute on function public.buyer_get_invoice(uuid) to authenticated;
