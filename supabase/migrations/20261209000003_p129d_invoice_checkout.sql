-- Prompt 129D: Invoice-first checkout for every payment (Phase 12C)
-- Every payment creates an invoice. Users land on /checkout/?id= before Flutterwave.
-- All amounts: integer kobo (minor units). No floats.
-- Down: supabase/rollbacks/20261209000003_p129d_invoice_checkout.down.sql

-- ---------------------------------------------------------------------------
-- PART 1 — Extend payments: new status values, invoice columns
-- ---------------------------------------------------------------------------
alter table public.payments drop constraint if exists payments_status_check;
alter table public.payments add constraint payments_status_check
  check (status in (
    -- legacy (kept for old rows)
    'pending',
    -- invoice-first statuses (P129D)
    'draft', 'pending_payment', 'processing', 'paid',
    'failed', 'expired', 'cancelled', 'refunded', 'partially_refunded'
  ));

alter table public.payments
  add column if not exists pay_number       text unique,
  add column if not exists breakdown_snapshot jsonb,
  add column if not exists expires_at       timestamptz,
  add column if not exists cancelled_at     timestamptz,
  add column if not exists superseded_by    uuid references public.payments (id) on delete set null;

create index if not exists payments_superseded_by_idx
  on public.payments (superseded_by) where superseded_by is not null;

create index if not exists payments_pending_payment_idx
  on public.payments (buyer_user_id, purpose, status)
  where status = 'pending_payment';

-- ---------------------------------------------------------------------------
-- PART 2 — pay_sequences: PAY-YYYY-NNNNNN
-- ---------------------------------------------------------------------------
create table if not exists public.pay_sequences (
  year integer primary key,
  seq  integer not null default 0
);

alter table public.pay_sequences enable row level security;

drop policy if exists pay_sequences_service on public.pay_sequences;
create policy pay_sequences_service on public.pay_sequences
  for all to service_role using (true) with check (true);

grant select, insert, update on public.pay_sequences to service_role;

create or replace function public.get_next_pay_number()
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_year integer := date_part('year', timezone('utc', now()))::integer;
  v_seq  integer;
begin
  insert into public.pay_sequences (year, seq) values (v_year, 1)
  on conflict (year) do update set seq = pay_sequences.seq + 1
  returning seq into v_seq;
  return 'PAY-' || v_year::text || '-' || lpad(v_seq::text, 6, '0');
end;
$$;

grant execute on function public.get_next_pay_number() to service_role;

-- ---------------------------------------------------------------------------
-- PART 3 — payment_attempts table
-- ---------------------------------------------------------------------------
create table if not exists public.payment_attempts (
  id              uuid primary key default gen_random_uuid(),
  payment_id      uuid not null references public.payments (id) on delete cascade,
  tx_ref          text not null unique,
  checkout_url    text,
  status          text not null default 'open'
    check (status in ('open', 'completed', 'cancelled', 'failed')),
  flw_tx_id       bigint,
  created_at      timestamptz not null default timezone('utc', now()),
  updated_at      timestamptz not null default timezone('utc', now())
);

create index if not exists payment_attempts_payment_idx
  on public.payment_attempts (payment_id, created_at desc);

create index if not exists payment_attempts_tx_ref_idx
  on public.payment_attempts (tx_ref);

alter table public.payment_attempts enable row level security;

drop policy if exists payment_attempts_service on public.payment_attempts;
create policy payment_attempts_service on public.payment_attempts
  for all to service_role using (true) with check (true);

drop policy if exists payment_attempts_buyer_read on public.payment_attempts;
create policy payment_attempts_buyer_read on public.payment_attempts
  for select to authenticated using (
    exists (
      select 1 from public.payments p
      where p.id = payment_id
        and p.buyer_user_id = auth.uid()
    )
  );

grant select, insert, update on public.payment_attempts to service_role;
grant select on public.payment_attempts to authenticated;

drop trigger if exists payment_attempts_set_updated_at on public.payment_attempts;
create trigger payment_attempts_set_updated_at
  before update on public.payment_attempts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- PART 4 — App settings for invoice expiry
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value) values
  ('payment.invoice_expiry_hours',          '"24"'),
  ('payment.service_payment_expiry_hours',  '"168"')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- PART 5 — purpose_config() helper: display label, expiry hours
-- ---------------------------------------------------------------------------
create or replace function public.purpose_config(p_purpose text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case p_purpose
    when 'buyer_starter'      then '{"label":"Buyer Starter pass","expiry_hours":24,"audience":"buyer"}'::jsonb
    when 'vendor_pro'         then '{"label":"Vendor Pro subscription","expiry_hours":24,"audience":"vendor"}'::jsonb
    when 'credit_topup'       then '{"label":"Credit top-up","expiry_hours":24,"audience":"buyer"}'::jsonb
    when 'inspection_fee'     then '{"label":"Inspection fee","expiry_hours":48,"audience":"buyer"}'::jsonb
    when 'inspection_balance' then '{"label":"Job completion balance","expiry_hours":168,"audience":"buyer"}'::jsonb
    when 'service_payment'    then '{"label":"Service payment","expiry_hours":168,"audience":"buyer"}'::jsonb
    when 'booking_fee'        then '{"label":"Booking fee","expiry_hours":24,"audience":"buyer"}'::jsonb
    when 'change_order'       then '{"label":"Change order","expiry_hours":72,"audience":"buyer"}'::jsonb
    when 'staged_fee'         then '{"label":"Staged payment fee","expiry_hours":24,"audience":"buyer"}'::jsonb
    else '{"label":"Payment","expiry_hours":24,"audience":"buyer"}'::jsonb
  end;
$$;

grant execute on function public.purpose_config(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- PART 6 — create_payment_invoice(purpose, ref_ids)
--   Computes amounts server-side, issues PAY number, creates pending_payment row.
--   Supersedes any open invoice for same purpose + subject.
--   Returns: { payment_id, pay_number, total_minor, breakdown }
-- ---------------------------------------------------------------------------
create or replace function public.create_payment_invoice(
  p_purpose   text,
  p_ref_ids   jsonb default '{}'
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid           uuid := auth.uid();
  v_booking_id    uuid;
  v_insp_id       uuid;
  v_amount        integer;
  v_description   text;
  v_for_label     text;
  v_vendor_id     uuid;
  v_config        jsonb;
  v_expiry_hours  integer;
  v_expires_at    timestamptz;
  v_rates         public.rate_settings;
  v_vat_minor     integer := 0;
  v_net_minor     integer;
  v_gross_minor   integer;
  v_line_items    jsonb;
  v_snapshot      jsonb;
  v_pay_number    text;
  v_payment_id    uuid;
  v_existing_id   uuid;
  v_booking_total integer;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_purpose not in (
    'buyer_starter','vendor_pro','credit_topup',
    'inspection_fee','inspection_balance',
    'service_payment','booking_fee','change_order','staged_fee'
  ) then
    raise exception 'invalid_purpose: %', p_purpose using errcode = '22023';
  end if;

  v_config       := public.purpose_config(p_purpose);
  v_expiry_hours := coalesce((v_config->>'expiry_hours')::integer, 24);

  -- Override expiry from app_settings for service payments
  if p_purpose in ('service_payment','inspection_balance','change_order') then
    begin
      select (value #>> '{}')::integer into v_expiry_hours
        from public.app_settings where key = 'payment.service_payment_expiry_hours';
    exception when others then null; end;
  else
    begin
      select (value #>> '{}')::integer into v_expiry_hours
        from public.app_settings where key = 'payment.invoice_expiry_hours';
    exception when others then null; end;
  end if;

  v_expires_at := timezone('utc', now()) + (v_expiry_hours || ' hours')::interval;
  v_rates      := public.get_active_rate_settings();

  -- ── Amount resolution (server-side only) ──────────────────────────────────
  if p_purpose = 'buyer_starter' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'buyer_starter_price_minor';
    exception when others then v_amount := null; end;
    v_amount      := coalesce(v_amount, 300000);
    v_description := 'Buyer Starter pass, 30 days';
    v_for_label   := 'Buyer Starter — 30 days of expanded access';

  elsif p_purpose = 'vendor_pro' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'vendor_pro_price_minor';
    exception when others then v_amount := null; end;
    v_amount      := coalesce(v_amount, 500000);
    v_description := 'Vendor Pro subscription';
    v_for_label   := 'Vendor Pro — full access and lead priority';

  elsif p_purpose = 'credit_topup' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'credit_pack_minor';
    exception when others then v_amount := null; end;
    v_amount      := coalesce(v_amount, 100000);
    v_description := 'Credit top-up';
    v_for_label   := 'Credit top-up — added to your AskAlert wallet';

  elsif p_purpose in ('inspection_fee', 'inspection_balance') then
    v_insp_id := (p_ref_ids->>'inspection_booking_id')::uuid;
    if v_insp_id is null then
      raise exception 'ref_ids.inspection_booking_id required for %', p_purpose
        using errcode = '22023';
    end if;
    if p_purpose = 'inspection_fee' then
      select ib.fee_minor, ib.vendor_profile_id
        into v_amount, v_vendor_id
        from public.inspection_bookings ib
        join public.bookings b on b.id = ib.booking_id
       where ib.id = v_insp_id
         and b.buyer_user_id = v_uid;
      if not found then
        raise exception 'inspection_not_found_or_forbidden' using errcode = '42501';
      end if;
      v_description := 'Inspection visit fee';
      v_for_label   := 'Inspection fee — visit and diagnosis';
    else
      -- inspection_balance: job total minus fee already paid
      select ib.vendor_profile_id,
             b.total_minor
        into v_vendor_id, v_booking_total
        from public.inspection_bookings ib
        join public.bookings b on b.id = ib.booking_id
       where ib.id = v_insp_id
         and b.buyer_user_id = v_uid;
      if not found then
        raise exception 'inspection_not_found_or_forbidden' using errcode = '42501';
      end if;
      -- Remaining = total - already paid inspection fees for same inspection
      select coalesce(v_booking_total - sum(p.amount_minor), v_booking_total)
        into v_amount
        from public.payments p
       where p.inspection_booking_id = v_insp_id
         and p.purpose = 'inspection_fee'
         and p.status = 'paid';
      v_amount      := greatest(v_amount, 0);
      v_description := 'Job completion balance';
      v_for_label   := 'Job completion — balance payment';
    end if;

  elsif p_purpose in ('service_payment', 'booking_fee', 'change_order') then
    v_booking_id := (p_ref_ids->>'booking_id')::uuid;
    if v_booking_id is null then
      raise exception 'ref_ids.booking_id required for %', p_purpose
        using errcode = '22023';
    end if;
    select b.total_minor, b.vendor_profile_id
      into v_amount, v_vendor_id
      from public.bookings b
     where b.id = v_booking_id
       and b.buyer_user_id = v_uid;
    if not found then
      raise exception 'booking_not_found_or_forbidden' using errcode = '42501';
    end if;
    v_description := v_config->>'label';
    v_for_label   := v_description || ' — ' || p_purpose;

  elsif p_purpose = 'staged_fee' then
    -- Staged fee is auto-computed from booking; not user-initiated directly
    raise exception 'staged_fee_not_user_initiated' using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'invalid_amount: computed amount is zero or null for purpose %', p_purpose
      using errcode = '22023';
  end if;

  -- ── VAT computation on plan/credit purposes ───────────────────────────────
  if v_rates.vat_enabled and p_purpose in ('buyer_starter','vendor_pro','credit_topup') then
    if v_rates.prices_include_vat then
      -- inclusive: net = round(gross / (1 + rate))
      v_net_minor  := floor(v_amount::numeric / (1 + v_rates.vat_pct / 100) + 0.5)::integer;
      v_vat_minor  := v_amount - v_net_minor;
      v_gross_minor := v_amount;
    else
      -- exclusive: vat = round(net * rate)
      v_vat_minor  := floor(v_amount::numeric * v_rates.vat_pct / 100 + 0.5)::integer;
      v_net_minor  := v_amount;
      v_gross_minor := v_amount + v_vat_minor;
    end if;
  else
    v_net_minor   := v_amount;
    v_vat_minor   := 0;
    v_gross_minor := v_amount;
  end if;

  -- ── Build breakdown snapshot ───────────────────────────────────────────────
  v_line_items := jsonb_build_array(
    jsonb_build_object(
      'label',       v_description,
      'unit_minor',  v_amount,
      'quantity',    1,
      'total_minor', v_amount
    )
  );

  v_snapshot := jsonb_build_object(
    'purpose',          p_purpose,
    'line_items',       v_line_items,
    'subtotal_minor',   v_amount,
    'discount_minor',   0,
    'vat_enabled',      v_rates.vat_enabled,
    'vat_pct',          v_rates.vat_pct,
    'vat_inclusive',    v_rates.prices_include_vat,
    'vat_minor',        v_vat_minor,
    'net_minor',        v_net_minor,
    'staged_fee_minor', 0,
    'total_minor',      v_gross_minor,
    'currency',         'NGN',
    'rates_id',         v_rates.id,
    'for_label',        v_for_label,
    'billed_to_label',  'Your AskAlert account',
    'computed_at',      timezone('utc', now())
  );

  -- ── Supersede open invoices of same purpose+subject ───────────────────────
  if p_purpose in ('buyer_starter','vendor_pro','credit_topup') then
    -- supersede open plan/credit invoices for this user
    update public.payments set
      status        = 'cancelled',
      cancelled_at  = timezone('utc', now()),
      superseded_by = null
     where buyer_user_id = v_uid
       and purpose       = p_purpose
       and status        in ('pending_payment', 'pending')
       and id != coalesce(v_payment_id, '00000000-0000-0000-0000-000000000000'::uuid)
    returning id into v_existing_id;
  elsif p_purpose in ('inspection_fee','inspection_balance') then
    update public.payments set
      status        = 'cancelled',
      cancelled_at  = timezone('utc', now())
     where buyer_user_id          = v_uid
       and inspection_booking_id  = v_insp_id
       and purpose                = p_purpose
       and status                 in ('pending_payment', 'pending');
  elsif p_purpose in ('service_payment','booking_fee','change_order') then
    update public.payments set
      status        = 'cancelled',
      cancelled_at  = timezone('utc', now())
     where buyer_user_id = v_uid
       and booking_id    = v_booking_id
       and purpose       = p_purpose
       and status        in ('pending_payment', 'pending');
  end if;

  -- ── Issue PAY number and create payment row ───────────────────────────────
  v_pay_number := public.get_next_pay_number();

  insert into public.payments (
    buyer_user_id, vendor_profile_id, provider, purpose,
    amount_minor, currency, status, description,
    pay_number, breakdown_snapshot, expires_at,
    net_minor, gross_minor, vat_minor,
    booking_id, inspection_booking_id,
    meta, rates_snapshot
  ) values (
    v_uid,
    v_vendor_id,
    'flutterwave',
    p_purpose,
    v_gross_minor,
    'NGN',
    'pending_payment',
    v_description,
    v_pay_number,
    v_snapshot,
    v_expires_at,
    v_net_minor,
    v_gross_minor,
    v_vat_minor,
    v_booking_id,
    v_insp_id,
    jsonb_build_object('ref_ids', p_ref_ids, 'purpose', p_purpose),
    row_to_json(v_rates)::jsonb
  )
  returning id into v_payment_id;

  return jsonb_build_object(
    'payment_id',    v_payment_id,
    'pay_number',    v_pay_number,
    'total_minor',   v_gross_minor,
    'currency',      'NGN',
    'expires_at',    v_expires_at,
    'status',        'pending_payment',
    'breakdown',     v_snapshot
  );
end;
$$;

grant execute on function public.create_payment_invoice(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- PART 7 — get_payment_invoice(payment_id)
--   Returns the invoice view safe for the calling user (buyer or vendor).
--   Never exposes commission, buyer ceiling, or other parties' data.
-- ---------------------------------------------------------------------------
create or replace function public.get_payment_invoice(
  p_payment_id uuid
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_payment   public.payments;
  v_attempt   public.payment_attempts;
  v_audience  text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_payment from public.payments where id = p_payment_id;
  if not found then
    raise exception 'invoice_not_found' using errcode = '42501';
  end if;

  -- Ownership: buyer or vendor (for service payments)
  if v_payment.buyer_user_id = v_uid then
    v_audience := 'buyer';
  elsif v_payment.vendor_profile_id is not null and exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_payment.vendor_profile_id
      and vp.user_id = v_uid
  ) then
    v_audience := 'vendor';
  elsif public.is_admin() then
    v_audience := 'admin';
  else
    raise exception 'invoice_forbidden' using errcode = '42501';
  end if;

  -- Latest payment attempt
  select * into v_attempt
    from public.payment_attempts
   where payment_id = p_payment_id
   order by created_at desc
   limit 1;

  return jsonb_build_object(
    'id',                p_payment_id,
    'pay_number',        v_payment.pay_number,
    'invoice_number',    v_payment.invoice_number,
    'receipt_number',    v_payment.receipt_number,
    'purpose',           v_payment.purpose,
    'status',            v_payment.status,
    'expires_at',        v_payment.expires_at,
    'cancelled_at',      v_payment.cancelled_at,
    'paid_at',           v_payment.paid_at,
    'created_at',        v_payment.created_at,
    'audience',          v_audience,
    -- Buyer-safe breakdown (strip commission details for non-admin)
    'breakdown',         case
      when v_audience = 'admin' then v_payment.breakdown_snapshot
      else v_payment.breakdown_snapshot - array['commission_pct','commission_minor','ceiling_minor']
    end,
    -- Attempt info (for processing state)
    'attempt_status',    v_attempt.status,
    'checkout_url',      case when v_attempt.status = 'open' then v_attempt.checkout_url else null end
  );
end;
$$;

grant execute on function public.get_payment_invoice(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- PART 8 — cancel_payment_invoice(payment_id)
-- ---------------------------------------------------------------------------
create or replace function public.cancel_payment_invoice(
  p_payment_id uuid
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_payment public.payments;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_payment
    from public.payments
   where id = p_payment_id;

  if not found then
    raise exception 'invoice_not_found' using errcode = '42501';
  end if;

  if v_payment.buyer_user_id != v_uid then
    raise exception 'invoice_forbidden' using errcode = '42501';
  end if;

  if v_payment.status not in ('pending_payment', 'pending', 'failed') then
    raise exception 'invoice_not_cancellable: status is %', v_payment.status
      using errcode = '22023';
  end if;

  update public.payments set
    status       = 'cancelled',
    cancelled_at = timezone('utc', now())
  where id = p_payment_id;

  return jsonb_build_object('cancelled', true, 'payment_id', p_payment_id);
end;
$$;

grant execute on function public.cancel_payment_invoice(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- PART 9 — prepare_payment_attempt(payment_id)
--   Called by the start-payment / initiate-payment edge function.
--   Checks ownership, status, expiry. Creates or reuses an open attempt.
--   Returns: attempt_id, tx_ref, amount_minor, payment details.
-- ---------------------------------------------------------------------------
create or replace function public.prepare_payment_attempt(
  p_payment_id uuid
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_payment     public.payments;
  v_attempt     public.payment_attempts;
  v_attempt_id  uuid;
  v_tx_ref      text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_payment from public.payments where id = p_payment_id;
  if not found then
    raise exception 'invoice_not_found' using errcode = '42501';
  end if;

  if v_payment.buyer_user_id != v_uid then
    raise exception 'invoice_forbidden' using errcode = '42501';
  end if;

  if v_payment.status not in ('pending_payment', 'pending', 'processing', 'failed') then
    raise exception 'invoice_not_payable: status is %', v_payment.status
      using errcode = '22023';
  end if;

  -- Check expiry
  if v_payment.expires_at is not null and v_payment.expires_at < timezone('utc', now()) then
    update public.payments set status = 'expired' where id = p_payment_id and status not in ('paid','cancelled','expired','refunded');
    raise exception 'invoice_expired' using errcode = '22023';
  end if;

  -- Reuse open attempt created within the last 15 minutes
  select * into v_attempt
    from public.payment_attempts
   where payment_id = p_payment_id
     and status     = 'open'
     and created_at > timezone('utc', now()) - interval '15 minutes'
   order by created_at desc
   limit 1;

  if found then
    return jsonb_build_object(
      'attempt_id',    v_attempt.id,
      'tx_ref',        v_attempt.tx_ref,
      'checkout_url',  v_attempt.checkout_url,
      'amount_minor',  v_payment.amount_minor,
      'currency',      v_payment.currency,
      'purpose',       v_payment.purpose,
      'description',   v_payment.description,
      'payment_id',    p_payment_id,
      'breakdown',     v_payment.breakdown_snapshot,
      'idempotent',    true
    );
  end if;

  -- Generate a fresh tx_ref
  v_tx_ref := 'aa_' || v_payment.purpose || '_' ||
              replace(v_uid::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payment_attempts (payment_id, tx_ref)
  values (p_payment_id, v_tx_ref)
  returning id into v_attempt_id;

  -- Transition to processing while Flutterwave call is in-flight
  update public.payments set status = 'processing'
   where id = p_payment_id
     and status in ('pending_payment', 'pending', 'failed');

  return jsonb_build_object(
    'attempt_id',    v_attempt_id,
    'tx_ref',        v_tx_ref,
    'checkout_url',  null,
    'amount_minor',  v_payment.amount_minor,
    'currency',      v_payment.currency,
    'purpose',       v_payment.purpose,
    'description',   v_payment.description,
    'payment_id',    p_payment_id,
    'breakdown',     v_payment.breakdown_snapshot,
    'idempotent',    false
  );
end;
$$;

grant execute on function public.prepare_payment_attempt(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- PART 10 — expire_stale_invoices(): run via pg_cron
-- ---------------------------------------------------------------------------
create or replace function public.expire_stale_invoices()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.payments set status = 'expired'
   where status in ('pending_payment', 'pending')
     and expires_at is not null
     and expires_at < timezone('utc', now());
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

grant execute on function public.expire_stale_invoices() to service_role;

-- Schedule expiry job (pg_cron extension; no-op if extension not present)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'expire-stale-invoices',
      '*/15 * * * *',
      $cron$select public.expire_stale_invoices();$cron$
    );
  end if;
exception when others then null;
end;
$$;

-- ---------------------------------------------------------------------------
-- PART 11 — Migrate existing pending payments to pending_payment
--   Existing rows from before P129D get expires_at = created_at + 48h
--   and a pay_number so they can be looked up.
-- ---------------------------------------------------------------------------
update public.payments set
  status        = 'pending_payment',
  expires_at    = created_at + interval '48 hours',
  pay_number    = public.get_next_pay_number()
 where status = 'pending'
   and pay_number is null;

-- ---------------------------------------------------------------------------
-- PART 12 — RLS for payments: scope buyer reads to own rows
-- ---------------------------------------------------------------------------
drop policy if exists payments_buyer_read on public.payments;
create policy payments_buyer_read on public.payments
  for select to authenticated using (
    buyer_user_id = auth.uid()
    or (vendor_profile_id is not null and exists (
      select 1 from public.vendor_profiles vp
       where vp.id = vendor_profile_id and vp.user_id = auth.uid()
    ))
    or public.is_admin()
  );

-- Remove overly broad authenticated grants added in earlier migrations
-- (service_role keeps full access; RPCs use security definer)
revoke insert, update, delete on public.payments from authenticated;
revoke insert, update, delete on public.payment_attempts from authenticated;
