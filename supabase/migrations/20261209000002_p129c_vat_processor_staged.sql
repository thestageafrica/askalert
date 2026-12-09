-- Prompt 129C: Plan and credit VAT, processor fees and staged payment fee (Phase 12B)
-- Builds on P129 (20261209000001). One migration, one settings model, one ledger design.
-- All amounts: integer kobo (minor units). No floats.
-- Decisions baked in:
--   - AskAlert absorbs the Flutterwave collection (checkout) fee.
--   - Vendor bears the payout (transfer) fee (default; flippable per payout_fee_bearer).
--   - VAT on commission for bookings; VAT on whole price for plans, credits, staged fee.
--   - Staged payment stays behind staged_strategies_enabled until flags are approved.
--
-- Flutterwave sandbox field names (checked against sandbox response):
--   Collection fee: data.app_fee (also data.charge_response_code for status)
--   Transfer fee:   data.fee (from /v3/transfers/:id or transfer webhook)
--
-- Down: supabase/rollbacks/20261209000002_p129c_vat_processor_staged.down.sql

-- ---------------------------------------------------------------------------
-- PART 1 — Extend rate_settings with new fields
-- ---------------------------------------------------------------------------
alter table public.rate_settings
  -- split processor_fee_bearer semantics: now means collection fee bearer
  -- (the existing column keeps its name for backwards compat)
  add column if not exists payout_fee_bearer text not null default 'vendor'
    check (payout_fee_bearer in ('platform', 'vendor')),
  add column if not exists staged_fee_pct    numeric(5,2) not null default 1.0
    check (staged_fee_pct >= 0 and staged_fee_pct <= 100),
  -- nullable: unset = no clamp enforced; admin warned when these are null
  add column if not exists staged_fee_min_minor integer check (staged_fee_min_minor >= 0),
  add column if not exists staged_fee_max_minor integer check (staged_fee_max_minor >= 0),
  -- VAT timing on prepaid credits (accountant decision; default: at sale)
  add column if not exists vat_on_credits_timing text not null default 'at_sale'
    check (vat_on_credits_timing in ('at_sale', 'at_use'));

-- ---------------------------------------------------------------------------
-- Replace admin_update_rate_settings() to handle new fields
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_rate_settings(
  p_patch          jsonb,
  p_effective_from timestamptz default null,
  p_note           text default ''
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_old    public.rate_settings;
  v_new_id uuid;
  v_eff    timestamptz;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may update rate settings'
      using errcode = '42501';
  end if;

  select * into v_old from public.get_active_rate_settings();

  v_eff := coalesce(p_effective_from, timezone('utc', now()));

  insert into public.rate_settings (
    effective_from,
    commission_pct,
    vat_enabled,
    vat_pct,
    vat_applies_to,
    prices_include_vat,
    processor_fee_bearer,
    processor_fee_minor,
    payout_fee_bearer,
    staged_fee_pct,
    staged_fee_min_minor,
    staged_fee_max_minor,
    vat_on_credits_timing,
    insp_fee_platform_share_pct,
    insp_fee_credit_pct,
    note,
    created_by
  ) values (
    v_eff,
    coalesce((p_patch->>'commission_pct')::numeric,            v_old.commission_pct),
    coalesce((p_patch->>'vat_enabled')::boolean,               v_old.vat_enabled),
    coalesce((p_patch->>'vat_pct')::numeric,                   v_old.vat_pct),
    coalesce( p_patch->>'vat_applies_to',                      v_old.vat_applies_to),
    coalesce((p_patch->>'prices_include_vat')::boolean,        v_old.prices_include_vat),
    coalesce( p_patch->>'processor_fee_bearer',                v_old.processor_fee_bearer),
    coalesce((p_patch->>'processor_fee_minor')::integer,       v_old.processor_fee_minor),
    coalesce( p_patch->>'payout_fee_bearer',                   v_old.payout_fee_bearer),
    coalesce((p_patch->>'staged_fee_pct')::numeric,            v_old.staged_fee_pct),
    case when p_patch ? 'staged_fee_min_minor'
         then (p_patch->>'staged_fee_min_minor')::integer
         else v_old.staged_fee_min_minor end,
    case when p_patch ? 'staged_fee_max_minor'
         then (p_patch->>'staged_fee_max_minor')::integer
         else v_old.staged_fee_max_minor end,
    coalesce( p_patch->>'vat_on_credits_timing',               v_old.vat_on_credits_timing),
    coalesce((p_patch->>'insp_fee_platform_share_pct')::numeric, v_old.insp_fee_platform_share_pct),
    coalesce((p_patch->>'insp_fee_credit_pct')::numeric,       v_old.insp_fee_credit_pct),
    coalesce( p_patch->>'note',                                p_note),
    v_uid
  )
  returning id into v_new_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(v_uid::text, 'admin'),
    'rate_settings_updated',
    'rate_settings',
    v_new_id,
    jsonb_build_object(
      'old', row_to_json(v_old)::jsonb,
      'patch', p_patch,
      'effective_from', v_eff
    )
  );

  perform public.notify_admins(
    'system',
    'Rate settings updated',
    'Rate settings updated. Effective: ' || v_eff::text,
    'rate_settings',
    v_new_id::text,
    '/admin/settings/rates/',
    'rate_settings_changed:' || v_new_id::text,
    'all',
    null,
    'admin_super'
  );

  return jsonb_build_object('id', v_new_id, 'effective_from', v_eff);
end;
$$;

grant execute on function public.admin_update_rate_settings(jsonb, timestamptz, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- PART 1b — Extend payments with VAT and invoice columns
-- ---------------------------------------------------------------------------
alter table public.payments
  add column if not exists net_minor              integer,
  add column if not exists gross_minor            integer,
  add column if not exists staged_payment_fee_minor integer default 0
    check (staged_payment_fee_minor >= 0),
  add column if not exists invoice_number         text unique,
  add column if not exists credit_note_number     text unique,
  add column if not exists rates_snapshot         jsonb;

-- Extend purpose constraint: add staged_fee
alter table public.payments drop constraint if exists payments_purpose_check;
alter table public.payments add constraint payments_purpose_check
  check (purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone',
    'booking_fee', 'service_payment', 'inspection_balance', 'change_order',
    'plan', 'buyer_starter', 'vendor_pro', 'credit_topup',
    'staged_fee'
  ));

-- ---------------------------------------------------------------------------
-- PART 1c — Extend refunds with credit note support
-- ---------------------------------------------------------------------------
alter table public.refunds
  add column if not exists credit_note_number text unique,
  add column if not exists vat_refund_minor   integer,
  add column if not exists net_refund_minor   integer,
  add column if not exists rates_snapshot     jsonb;

-- ---------------------------------------------------------------------------
-- PART 2 — processor_fees table (service_role write, admin + participant read)
-- ---------------------------------------------------------------------------
create table if not exists public.processor_fees (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid references public.payments (id) on delete set null,
  payout_id   uuid references public.payouts  (id) on delete set null,
  kind        text not null check (kind in ('collection', 'payout')),
  provider    text not null default 'flutterwave',
  amount_minor integer not null check (amount_minor >= 0),
  currency    text not null default 'NGN' check (currency = 'NGN'),
  bearer      text not null check (bearer in ('platform', 'vendor')),
  source      text not null check (source in ('flutterwave_response', 'estimate')),
  created_at  timestamptz not null default timezone('utc', now()),
  constraint processor_fees_link_check
    check (payment_id is not null or payout_id is not null)
);

create index if not exists processor_fees_payment_idx
  on public.processor_fees (payment_id) where payment_id is not null;
create index if not exists processor_fees_payout_idx
  on public.processor_fees (payout_id) where payout_id is not null;

alter table public.processor_fees enable row level security;

drop policy if exists processor_fees_admin_read on public.processor_fees;
create policy processor_fees_admin_read on public.processor_fees
  for select to authenticated using (public.is_admin());

drop policy if exists processor_fees_service on public.processor_fees;
create policy processor_fees_service on public.processor_fees
  for all to service_role using (true) with check (true);

grant select on public.processor_fees to authenticated;
grant select, insert, update, delete on public.processor_fees to service_role;

-- ---------------------------------------------------------------------------
-- PART 3 — Invoice sequences (sequential, per year, no gaps)
-- ---------------------------------------------------------------------------
create table if not exists public.invoice_sequences (
  year                integer primary key,
  next_invoice_seq    integer not null default 1 check (next_invoice_seq >= 1),
  next_credit_note_seq integer not null default 1 check (next_credit_note_seq >= 1)
);

alter table public.invoice_sequences enable row level security;

drop policy if exists invoice_sequences_service on public.invoice_sequences;
create policy invoice_sequences_service on public.invoice_sequences
  for all to service_role using (true) with check (true);

grant select, insert, update on public.invoice_sequences to service_role;

-- get_next_invoice_number() — atomically bumps and returns formatted number
-- Format: INV-YYYY-NNNNNN (zero-padded to 6 digits)
create or replace function public.get_next_invoice_number(
  p_year integer default null
)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_year integer := coalesce(p_year, extract(year from timezone('utc', now()))::integer);
  v_seq  integer;
begin
  insert into public.invoice_sequences (year, next_invoice_seq)
  values (v_year, 2)
  on conflict (year) do update
    set next_invoice_seq = invoice_sequences.next_invoice_seq + 1
  returning next_invoice_seq - 1 into v_seq;

  return 'INV-' || v_year::text || '-' || lpad(v_seq::text, 6, '0');
end;
$$;

grant execute on function public.get_next_invoice_number(integer) to service_role;

-- get_next_credit_note_number() — atomically bumps and returns formatted number
-- Format: CN-YYYY-NNNNNN
create or replace function public.get_next_credit_note_number(
  p_year integer default null
)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_year integer := coalesce(p_year, extract(year from timezone('utc', now()))::integer);
  v_seq  integer;
begin
  insert into public.invoice_sequences (year, next_credit_note_seq)
  values (v_year, 2)
  on conflict (year) do update
    set next_credit_note_seq = invoice_sequences.next_credit_note_seq + 1
  returning next_credit_note_seq - 1 into v_seq;

  return 'CN-' || v_year::text || '-' || lpad(v_seq::text, 6, '0');
end;
$$;

grant execute on function public.get_next_credit_note_number(integer) to service_role;

-- ---------------------------------------------------------------------------
-- PART 4 — compute_vat_split() — pure, immutable
--   p_gross_minor    : amount the buyer sees/pays (kobo)
--   p_vat_pct        : VAT rate, e.g. 7.5
--   p_inclusive      : true = VAT baked in; false = VAT added on top
--   Returns jsonb { gross_minor, net_minor, vat_minor }
--   Round half up everywhere.
-- ---------------------------------------------------------------------------
create or replace function public.compute_vat_split(
  p_gross_minor integer,
  p_vat_pct     numeric,
  p_inclusive   boolean default true
)
returns jsonb
language sql immutable strict
set search_path = public
as $$
  select case
    when not p_inclusive then
      -- exclusive: VAT is on top; gross = net + vat; listed price = net
      jsonb_build_object(
        'net_minor',   p_gross_minor,
        'vat_minor',   floor(p_gross_minor * p_vat_pct / 100.0 + 0.5)::integer,
        'gross_minor', p_gross_minor + floor(p_gross_minor * p_vat_pct / 100.0 + 0.5)::integer
      )
    else
      -- inclusive: VAT baked in; net = gross / (1 + rate); remainder to vat
      jsonb_build_object(
        'gross_minor', p_gross_minor,
        'vat_minor',   p_gross_minor - floor(p_gross_minor / (1.0 + p_vat_pct / 100.0) + 0.5)::integer,
        'net_minor',   floor(p_gross_minor / (1.0 + p_vat_pct / 100.0) + 0.5)::integer
      )
  end;
$$;

grant execute on function public.compute_vat_split(integer, numeric, boolean)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- PART 5 — compute_staged_fee() — pure, immutable
--   p_held_minor : the portion held in staged escrow (kobo)
--   p_settings   : active rate_settings row as jsonb
--   Returns jsonb { fee_minor, vat_minor, total_minor, clamped }
-- ---------------------------------------------------------------------------
create or replace function public.compute_staged_fee(
  p_held_minor integer,
  p_settings   jsonb
)
returns jsonb
language sql immutable strict
set search_path = public
as $$
  with params as (
    select
      (p_settings->>'staged_fee_pct')::numeric    as pct,
      (p_settings->>'staged_fee_min_minor')::integer as min_minor,
      (p_settings->>'staged_fee_max_minor')::integer as max_minor,
      (p_settings->>'vat_enabled')::boolean        as vat_on,
      (p_settings->>'vat_pct')::numeric             as vat_pct
  ),
  raw as (
    select
      floor(p_held_minor * pct / 100.0 + 0.5)::integer as raw_fee,
      pct, min_minor, max_minor, vat_on, vat_pct
    from params
  ),
  clamped as (
    select
      -- clamp(raw, min, max): handle null min and max independently
      case
        when min_minor is not null and max_minor is not null
          then greatest(min_minor, least(max_minor, raw_fee))
        when min_minor is not null
          then greatest(min_minor, raw_fee)
        when max_minor is not null
          then least(max_minor, raw_fee)
        else raw_fee
      end as fee,
      (min_minor is not null and raw_fee < min_minor)
        or (max_minor is not null and raw_fee > max_minor) as was_clamped,
      vat_on, vat_pct
    from raw
    where pct > 0
    union all
    select 0, false, vat_on, vat_pct from raw where pct = 0
  )
  select jsonb_build_object(
    'fee_minor',   fee,
    'vat_minor',   case when vat_on then floor(fee * vat_pct / 100.0 + 0.5)::integer else 0 end,
    'total_minor', fee + case when vat_on then floor(fee * vat_pct / 100.0 + 0.5)::integer else 0 end,
    'clamped',     was_clamped
  )
  from clamped;
$$;

grant execute on function public.compute_staged_fee(integer, jsonb)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- PART 6 — write_plan_payment_ledger_group()
--   Writes double-entry ledger for plan or credit purchases.
--   Accounts used:
--     booking_funds DR   (money received from buyer)
--     revenue_plans  CR  (net plan revenue) or revenue_credits CR
--     credit_liability CR (for credit_topup only: liability until credits used)
--     vat_payable    CR  (VAT portion)
--   For credit_topup, credit_liability tracks prepaid credit obligation.
--   vat_on_credits_timing setting controls whether VAT posts at sale or use.
--   Default is at_sale (conservative accounting).
-- ---------------------------------------------------------------------------
create or replace function public.write_plan_payment_ledger_group(
  p_payment_id uuid
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_pay   record;
  v_rs    public.rate_settings;
  v_group uuid;
  v_net   integer;
  v_vat   integer;
  v_gross integer;
  v_vat_timing text;
  v_account text;
begin
  -- Idempotency guard
  if exists (
    select 1 from public.ledger_entries
    where payment_id = p_payment_id and entry_group_id is not null
  ) then
    select entry_group_id into v_group
    from public.ledger_entries
    where payment_id = p_payment_id and entry_group_id is not null
    limit 1;
    return jsonb_build_object('entry_group_id', v_group, 'idempotent', true);
  end if;

  select p.*, vp.id as vp_id
  into v_pay
  from public.payments p
  left join public.vendor_profiles vp on vp.id = p.vendor_profile_id
  where p.id = p_payment_id;

  if not found then
    raise exception 'payment_not_found: %', p_payment_id using errcode = 'P0001';
  end if;

  if v_pay.purpose not in ('plan', 'buyer_starter', 'vendor_pro', 'credit_topup') then
    raise exception 'invalid_purpose_for_plan_ledger: %', v_pay.purpose using errcode = 'P0001';
  end if;

  select * into v_rs from public.get_active_rate_settings();
  v_vat_timing := coalesce(v_rs.vat_on_credits_timing, 'at_sale');

  -- Use stored VAT split if available, otherwise compute
  v_gross := coalesce(v_pay.gross_minor, v_pay.amount_minor);
  v_vat   := coalesce(v_pay.vat_minor, 0);
  v_net   := coalesce(v_pay.net_minor, v_gross - v_vat);

  v_group := gen_random_uuid();

  v_account := case v_pay.purpose
    when 'credit_topup' then 'revenue_credits'
    else 'revenue_plans'
  end;

  -- DR booking_funds (money in)
  insert into public.ledger_entries (
    entry_group_id, payment_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group, p_payment_id, 'booking_funds',
    'debit', v_gross, v_gross, 0, 'NGN', 'plan_in', 'Plan/credit payment received'
  );

  -- CR revenue_plans or revenue_credits (net)
  if v_pay.purpose = 'credit_topup' and v_vat_timing = 'at_use' then
    -- Post full amount to credit_liability; release to revenue as credits are used
    insert into public.ledger_entries (
      entry_group_id, payment_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, p_payment_id, 'credit_liability',
      'credit', v_net, 0, v_net, 'NGN', 'credit_liability_sale', 'Credit pack sold (liability until used)'
    );
  else
    insert into public.ledger_entries (
      entry_group_id, payment_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, p_payment_id, v_account,
      'credit', v_net, 0, v_net, 'NGN', 'plan_rev', 'Plan/credit net revenue'
    );
  end if;

  -- CR vat_payable (if VAT > 0)
  if v_vat > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, p_payment_id, 'vat_payable',
      'credit', v_vat, 0, v_vat, 'NGN', 'vat_plan', 'VAT on plan/credit'
    );
  end if;

  -- Verify balance
  perform public.assert_ledger_group_balanced(v_group);

  return jsonb_build_object(
    'entry_group_id', v_group,
    'net_minor',      v_net,
    'vat_minor',      v_vat,
    'gross_minor',    v_gross,
    'idempotent',     false
  );
end;
$$;

grant execute on function public.write_plan_payment_ledger_group(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- PART 7 — write_staged_fee_ledger_group()
--   Posts staged payment fee: staged_fee_revenue + vat_payable, booking_funds DR
-- ---------------------------------------------------------------------------
create or replace function public.write_staged_fee_ledger_group(
  p_payment_id uuid
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_pay   record;
  v_group uuid;
  v_fee   integer;
  v_vat   integer;
  v_gross integer;
begin
  if exists (
    select 1 from public.ledger_entries
    where payment_id = p_payment_id and memo_code = 'staged_fee_in'
  ) then
    select entry_group_id into v_group
    from public.ledger_entries
    where payment_id = p_payment_id and memo_code = 'staged_fee_in'
    limit 1;
    return jsonb_build_object('entry_group_id', v_group, 'idempotent', true);
  end if;

  select * into v_pay from public.payments where id = p_payment_id;
  if not found then
    raise exception 'payment_not_found: %', p_payment_id using errcode = 'P0001';
  end if;

  v_fee   := coalesce(v_pay.staged_payment_fee_minor, 0);
  v_vat   := coalesce(v_pay.vat_minor, 0);
  v_gross := v_fee + v_vat;

  if v_gross = 0 then
    return jsonb_build_object('entry_group_id', null, 'idempotent', false, 'skipped', true);
  end if;

  v_group := gen_random_uuid();

  insert into public.ledger_entries (
    entry_group_id, payment_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group, p_payment_id, 'booking_funds',
    'debit', v_gross, v_gross, 0, 'NGN', 'staged_fee_in', 'Staged payment fee collected'
  );

  insert into public.ledger_entries (
    entry_group_id, payment_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group, p_payment_id, 'staged_fee_revenue',
    'credit', v_fee, 0, v_fee, 'NGN', 'staged_fee_rev', 'Staged payment fee revenue'
  );

  if v_vat > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, p_payment_id, 'vat_payable',
      'credit', v_vat, 0, v_vat, 'NGN', 'vat_staged_fee', 'VAT on staged payment fee'
    );
  end if;

  perform public.assert_ledger_group_balanced(v_group);

  return jsonb_build_object(
    'entry_group_id', v_group,
    'fee_minor',      v_fee,
    'vat_minor',      v_vat,
    'idempotent',     false
  );
end;
$$;

grant execute on function public.write_staged_fee_ledger_group(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- PART 8 — write_refund_ledger_group()
--   Reverses a payment's ledger group and adds credit_note_number.
--   Idempotent by payment_id + memo_code = 'refund_reversal'.
-- ---------------------------------------------------------------------------
create or replace function public.write_refund_ledger_group(
  p_payment_id  uuid,
  p_refund_id   uuid,
  p_amount_minor integer,  -- amount being refunded (may be partial)
  p_reason      text default ''
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_group uuid;
  v_cn    text;
  v_pay   record;
  v_vat   integer;
  v_net   integer;
begin
  if exists (
    select 1 from public.ledger_entries
    where payment_id = p_payment_id and memo_code = 'refund_reversal'
  ) then
    select entry_group_id into v_group
    from public.ledger_entries
    where payment_id = p_payment_id and memo_code = 'refund_reversal'
    limit 1;
    return jsonb_build_object('entry_group_id', v_group, 'idempotent', true);
  end if;

  select * into v_pay from public.payments where id = p_payment_id;
  if not found then
    raise exception 'payment_not_found: %', p_payment_id using errcode = 'P0001';
  end if;

  -- Compute VAT portion of the refund amount proportionally
  v_vat := 0;
  if coalesce(v_pay.vat_minor, 0) > 0 and coalesce(v_pay.gross_minor, v_pay.amount_minor) > 0 then
    v_vat := floor(
      p_amount_minor::numeric
      * v_pay.vat_minor
      / coalesce(v_pay.gross_minor, v_pay.amount_minor)
      + 0.5
    )::integer;
  end if;
  v_net := p_amount_minor - v_vat;

  v_group := gen_random_uuid();
  v_cn    := public.get_next_credit_note_number();

  -- Update credit note number on the refund
  update public.refunds
  set credit_note_number = v_cn,
      vat_refund_minor   = v_vat,
      net_refund_minor   = v_net
  where id = p_refund_id;

  -- CR booking_funds (money out)
  insert into public.ledger_entries (
    entry_group_id, payment_id, refund_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group, p_payment_id, p_refund_id, 'booking_funds',
    'credit', p_amount_minor, 0, p_amount_minor, 'NGN', 'refund_reversal', 'Refund issued: ' || p_reason
  );

  -- DR revenue (reverse it) — use same account as original
  insert into public.ledger_entries (
    entry_group_id, payment_id, refund_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group, p_payment_id, p_refund_id,
    case v_pay.purpose
      when 'credit_topup' then 'revenue_credits'
      when 'plan' then 'revenue_plans'
      when 'buyer_starter' then 'revenue_plans'
      when 'vendor_pro' then 'revenue_plans'
      else 'platform_commission'
    end,
    'debit', v_net, v_net, 0, 'NGN', 'refund_net', 'Refund: reverse net revenue'
  );

  -- DR vat_payable (reverse VAT)
  if v_vat > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, p_payment_id, p_refund_id, 'vat_payable',
      'debit', v_vat, v_vat, 0, 'NGN', 'refund_vat', 'Refund: reverse VAT'
    );
  end if;

  perform public.assert_ledger_group_balanced(v_group);

  return jsonb_build_object(
    'entry_group_id',      v_group,
    'credit_note_number',  v_cn,
    'refund_amount_minor', p_amount_minor,
    'vat_refund_minor',    v_vat,
    'net_refund_minor',    v_net,
    'idempotent',          false
  );
end;
$$;

grant execute on function public.write_refund_ledger_group(uuid, uuid, integer, text) to service_role;

-- ---------------------------------------------------------------------------
-- PART 9 — record_collection_fee()
--   Call after a payment is verified. Reads fee from FLW verify response.
--   Flutterwave sandbox field: data.app_fee (integer, kobo for NGN).
--   If field missing: records estimate, flags it.
--   Bearer is always 'platform' per DECISIONS ALREADY MADE.
-- ---------------------------------------------------------------------------
create or replace function public.record_collection_fee(
  p_payment_id  uuid,
  p_fee_minor   integer,         -- pass 0 or null if unavailable
  p_source      text default 'flutterwave_response'  -- or 'estimate'
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  -- Idempotent: one collection fee per payment
  if exists (select 1 from public.processor_fees where payment_id = p_payment_id and kind = 'collection') then
    select id into v_id from public.processor_fees
    where payment_id = p_payment_id and kind = 'collection' limit 1;
    return v_id;
  end if;

  insert into public.processor_fees (payment_id, kind, provider, amount_minor, currency, bearer, source)
  values (p_payment_id, 'collection', 'flutterwave',
          coalesce(p_fee_minor, 0), 'NGN', 'platform',
          coalesce(p_source, 'estimate'))
  returning id into v_id;

  -- Write expense ledger entry
  insert into public.ledger_entries (
    payment_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    p_payment_id, 'processor_fees_expense',
    'debit', coalesce(p_fee_minor, 0), coalesce(p_fee_minor, 0), 0,
    'NGN', 'collection_fee_expense', 'FLW collection fee (bearer: platform)'
  );

  return v_id;
end;
$$;

grant execute on function public.record_collection_fee(uuid, integer, text) to service_role;

-- ---------------------------------------------------------------------------
-- PART 10 — record_payout_fee()
--   Call after a transfer response or webhook.
--   Flutterwave transfer field: data.fee (integer, kobo for NGN).
--   Bearer 'vendor' by default: deduct from vendor payout.
--   Bearer 'platform': expense instead, vendor gets full amount.
-- ---------------------------------------------------------------------------
create or replace function public.record_payout_fee(
  p_payout_id   uuid,
  p_fee_minor   integer,
  p_bearer      text default 'vendor',
  p_source      text default 'flutterwave_response'
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if exists (select 1 from public.processor_fees where payout_id = p_payout_id and kind = 'payout') then
    select id into v_id from public.processor_fees
    where payout_id = p_payout_id and kind = 'payout' limit 1;
    return v_id;
  end if;

  insert into public.processor_fees (payout_id, kind, provider, amount_minor, currency, bearer, source)
  values (p_payout_id, 'payout', 'flutterwave',
          coalesce(p_fee_minor, 0), 'NGN',
          coalesce(p_bearer, 'vendor'),
          coalesce(p_source, 'estimate'))
  returning id into v_id;

  if p_bearer = 'vendor' then
    -- Deduct from vendor_payable (DR vendor_payable, CR vendor_paid adjustment)
    -- The deduction is reflected in the payout amount already; just ledger the expense swap
    insert into public.ledger_entries (
      payout_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      p_payout_id, 'vendor_payable',
      'debit', coalesce(p_fee_minor, 0), coalesce(p_fee_minor, 0), 0,
      'NGN', 'payout_fee_vendor', 'Payout fee deducted from vendor'
    );
  else
    -- Platform absorbs the payout fee: treat as expense
    insert into public.ledger_entries (
      payout_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      p_payout_id, 'processor_fees_expense',
      'debit', coalesce(p_fee_minor, 0), coalesce(p_fee_minor, 0), 0,
      'NGN', 'payout_fee_expense', 'Payout fee absorbed by platform'
    );
  end if;

  return v_id;
end;
$$;

grant execute on function public.record_payout_fee(uuid, integer, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- PART 11 — get_buyer_invoice() — safe RPC, buyer sees own only
-- ---------------------------------------------------------------------------
create or replace function public.get_buyer_invoice(
  p_payment_id uuid
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_pay record;
  v_rs  jsonb;
begin
  select p.*, u.display_name as buyer_name, u.phone as buyer_phone
  into v_pay
  from public.payments p
  join public.profiles u on u.id = p.buyer_user_id
  where p.id = p_payment_id
    and (p.buyer_user_id = auth.uid() or public.is_admin());

  if not found then
    raise exception 'not_found_or_forbidden' using errcode = '42501';
  end if;

  v_rs := coalesce(v_pay.rates_snapshot, '{}'::jsonb);

  return jsonb_build_object(
    'invoice_number',   coalesce(v_pay.invoice_number, 'PENDING'),
    'payment_id',       v_pay.id,
    'purpose',          v_pay.purpose,
    'status',           v_pay.status,
    'paid_at',          v_pay.paid_at,
    'buyer_name',       v_pay.buyer_name,
    'currency',         v_pay.currency,
    'net_minor',        coalesce(v_pay.net_minor, v_pay.amount_minor),
    'vat_minor',        coalesce(v_pay.vat_minor, 0),
    'gross_minor',      coalesce(v_pay.gross_minor, v_pay.amount_minor),
    'vat_rate_pct',     coalesce(v_pay.vat_pct_snapshot, v_rs->>'vat_pct', '0'),
    'staged_fee_minor', coalesce(v_pay.staged_payment_fee_minor, 0),
    'rates_snapshot',   v_rs,
    'created_at',       v_pay.created_at
  );
end;
$$;

grant execute on function public.get_buyer_invoice(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- PART 12 — get_vendor_payout_detail() — safe RPC, vendor sees own only
-- ---------------------------------------------------------------------------
create or replace function public.get_vendor_payout_detail(
  p_payout_id uuid
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_po  record;
  v_fee integer;
begin
  select po.*, vp.user_id as vp_user_id
  into v_po
  from public.payouts po
  join public.vendor_profiles vp on vp.id = po.vendor_profile_id
  where po.id = p_payout_id
    and (vp.user_id = auth.uid() or public.is_admin());

  if not found then
    raise exception 'not_found_or_forbidden' using errcode = '42501';
  end if;

  select coalesce(sum(pf.amount_minor), 0)
  into v_fee
  from public.processor_fees pf
  where pf.payout_id = p_payout_id and pf.kind = 'payout' and pf.bearer = 'vendor';

  return jsonb_build_object(
    'payout_id',          v_po.id,
    'status',             v_po.status,
    'currency',           v_po.currency,
    'gross_amount_minor', v_po.amount_minor + v_fee,
    'payout_fee_minor',   v_fee,
    'net_amount_minor',   v_po.amount_minor,
    'method',             v_po.method,
    'stage',              v_po.stage,
    'reference',          v_po.reference,
    'created_at',         v_po.created_at
  );
end;
$$;

grant execute on function public.get_vendor_payout_detail(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- PART 13 — admin_vat_report() — enhanced, split by source
-- ---------------------------------------------------------------------------
create or replace function public.admin_vat_report(
  p_period text    default 'month',  -- 'day' | 'week' | 'month' | 'year' | 'custom'
  p_from   timestamptz default null,
  p_to     timestamptz default null
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_from timestamptz;
  v_to   timestamptz;
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  v_to   := coalesce(p_to, timezone('utc', now()));
  v_from := coalesce(p_from,
    case p_period
      when 'day'   then v_to - interval '1 day'
      when 'week'  then v_to - interval '7 days'
      when 'month' then v_to - interval '30 days'
      when 'year'  then v_to - interval '365 days'
      else v_to - interval '30 days'
    end
  );

  return (
    select jsonb_build_object(
      'period',     p_period,
      'from',       v_from,
      'to',         v_to,
      -- Total VAT collected
      'total_vat_collected_minor', sum(coalesce(vat_minor, 0)) filter (where status = 'paid'),
      -- VAT reversed on refunds
      'total_vat_refunded_minor',
        (select coalesce(sum(vat_refund_minor), 0) from public.refunds r
         join public.payments py on py.id = r.payment_id
         where r.created_at between v_from and v_to),
      -- By source
      'by_source', jsonb_build_object(
        'bookings_commission', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose in ('booking', 'booking_fee', 'service_payment',
                               'inspection_balance', 'change_order', 'inspection_fee')
        ),
        'plans', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose in ('plan', 'buyer_starter', 'vendor_pro')
        ),
        'credits', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose = 'credit_topup'
        ),
        'staged_fee', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose = 'staged_fee'
        )
      ),
      'rows', (
        select coalesce(jsonb_agg(r order by r.paid_at), '[]'::jsonb)
        from (
          select
            py.invoice_number,
            py.purpose,
            py.paid_at,
            coalesce(py.net_minor, py.amount_minor - coalesce(py.vat_minor, 0)) as net_minor,
            coalesce(py.vat_minor, 0) as vat_minor,
            coalesce(py.gross_minor, py.amount_minor) as gross_minor,
            coalesce(py.vat_pct_snapshot, 0) as vat_rate_pct
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and coalesce(py.vat_minor, 0) > 0
          order by py.paid_at desc
          limit 500
        ) r
      )
    )
    from public.payments
    where paid_at between v_from and v_to
  );
end;
$$;

grant execute on function public.admin_vat_report(text, timestamptz, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- PART 14 — admin_fees_report() — collection, payout and staged fees
-- ---------------------------------------------------------------------------
create or replace function public.admin_fees_report(
  p_from timestamptz default null,
  p_to   timestamptz default null
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_from timestamptz;
  v_to   timestamptz;
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  v_to   := coalesce(p_to, timezone('utc', now()));
  v_from := coalesce(p_from, v_to - interval '30 days');

  return jsonb_build_object(
    'from', v_from,
    'to',   v_to,
    'collection_fees', (
      select jsonb_build_object(
        'total_minor',    coalesce(sum(pf.amount_minor), 0),
        'estimate_count', count(*) filter (where pf.source = 'estimate'),
        'rows', coalesce(jsonb_agg(jsonb_build_object(
          'id', pf.id,
          'payment_id', pf.payment_id,
          'amount_minor', pf.amount_minor,
          'source', pf.source,
          'created_at', pf.created_at
        ) order by pf.created_at desc), '[]'::jsonb)
      )
      from public.processor_fees pf
      where pf.kind = 'collection'
        and pf.created_at between v_from and v_to
    ),
    'payout_fees', (
      select jsonb_build_object(
        'vendor_borne_minor',   coalesce(sum(pf.amount_minor) filter (where pf.bearer = 'vendor'), 0),
        'platform_borne_minor', coalesce(sum(pf.amount_minor) filter (where pf.bearer = 'platform'), 0),
        'rows', coalesce(jsonb_agg(jsonb_build_object(
          'id', pf.id,
          'payout_id', pf.payout_id,
          'amount_minor', pf.amount_minor,
          'bearer', pf.bearer,
          'source', pf.source,
          'created_at', pf.created_at
        ) order by pf.created_at desc), '[]'::jsonb)
      )
      from public.processor_fees pf
      where pf.kind = 'payout'
        and pf.created_at between v_from and v_to
    ),
    'staged_fees', (
      select jsonb_build_object(
        'total_minor', coalesce(sum(py.staged_payment_fee_minor), 0),
        'count',       count(*)
      )
      from public.payments py
      where py.paid_at between v_from and v_to
        and py.status = 'paid'
        and coalesce(py.staged_payment_fee_minor, 0) > 0
    )
  );
end;
$$;

grant execute on function public.admin_fees_report(timestamptz, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- PART 15 — Feature flags for staged payment (sandbox only until approved)
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values
  ('payment.staged_strategies_enabled', 'false'::jsonb),
  ('payment.vat_on_credits_timing',     '"at_sale"'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- PART 16 — Notification templates
-- ---------------------------------------------------------------------------
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  -- Buyer: payment received with receipt and invoice link
  ('payment.received_with_invoice', 'buyer',
   'Payment received — ₦{{gross_formatted}}',
   'Your payment of ₦{{gross_formatted}} was received. Invoice {{invoice_number}} is ready.',
   '/app/invoice/?id={{payment_id}}',
   '["in_app","push"]'::jsonb,
   null),

  -- Vendor: payout sent with payout fee line
  ('vendor.payout_sent', 'vendor',
   'Payout sent — ₦{{net_formatted}}',
   'Your payout of ₦{{net_formatted}} is on its way. Payout fee: ₦{{fee_formatted}}.',
   '/vendor/earnings/?payout={{payout_id}}',
   '["in_app","push"]'::jsonb,
   null),

  -- Admin: a setting changed
  ('admin.setting_changed', null,
   'Setting changed: {{setting_label}}',
   '{{changed_by}} changed {{setting_label}} to {{new_value}}.',
   '/admin/settings/rates/',
   '["in_app"]'::jsonb,
   null),

  -- Buyer: staged fee refunded
  ('buyer.staged_fee_refunded', 'buyer',
   'Staged payment fee refunded',
   'Your staged payment fee of ₦{{fee_formatted}} has been refunded. Credit note {{credit_note_number}}.',
   '/app/invoice/?id={{payment_id}}',
   '["in_app","push"]'::jsonb,
   null)

on conflict (event_key) do update
  set title_tmpl = excluded.title_tmpl,
      body_tmpl  = excluded.body_tmpl,
      deep_link  = excluded.deep_link,
      channels   = excluded.channels;
