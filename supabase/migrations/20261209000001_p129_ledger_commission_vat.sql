-- Prompt 129: Payment records, double-entry ledger, commission and VAT (Phase 12)
-- Block A (MONEY RULES) and Block B (NOTIFY RULES) govern this migration.
-- Extends payments, ledger_entries, payouts; creates rate_settings (versioned,
-- effective-dated); adds split_payment(), write_payment_ledger_group(),
-- receipt/statement/report functions and vendor VAT fields.
-- All amounts: integer kobo (minor units). No floats.
-- Down: supabase/rollbacks/20261209000001_p129_ledger_commission_vat.down.sql

-- ---------------------------------------------------------------------------
-- 1. Extend payments — add snapshot and computed columns
-- ---------------------------------------------------------------------------
alter table public.payments
  add column if not exists processor_fee_minor integer not null default 0
    check (processor_fee_minor >= 0),
  add column if not exists commission_pct_snapshot numeric(5,2),
  add column if not exists vat_pct_snapshot numeric(5,2),
  add column if not exists commission_minor integer,
  add column if not exists vat_minor integer,
  add column if not exists vendor_amount_minor integer,
  add column if not exists refunded_at timestamptz;

-- Extend purpose constraint to cover Phase 12 purposes.
alter table public.payments drop constraint if exists payments_purpose_check;
alter table public.payments add constraint payments_purpose_check
  check (purpose in (
    -- legacy names kept for existing rows
    'booking', 'inspection_fee', 'job_balance', 'milestone',
    -- canonical Phase 12 names
    'booking_fee', 'service_payment', 'inspection_balance', 'change_order',
    -- plan / credit
    'plan', 'buyer_starter', 'vendor_pro', 'credit_topup'
  ));

-- ---------------------------------------------------------------------------
-- 2. Extend ledger_entries for proper double-entry bookkeeping
--    Existing rows keep their direction/amount_minor columns (backward compat).
--    New code uses entry_group_id + debit_minor / credit_minor + memo_code.
-- ---------------------------------------------------------------------------
alter table public.ledger_entries
  add column if not exists entry_group_id uuid,
  add column if not exists debit_minor  integer check (debit_minor  >= 0),
  add column if not exists credit_minor integer check (credit_minor >= 0),
  add column if not exists memo_code text;

create index if not exists ledger_entries_group_idx
  on public.ledger_entries (entry_group_id)
  where entry_group_id is not null;

-- Immutability: ledger entries must never be updated or deleted.
create or replace function public.ledger_entries_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'ledger_immutable: ledger entries are write-once and cannot be changed'
    using errcode = '23000';
end;
$$;

drop trigger if exists ledger_entries_no_update on public.ledger_entries;
create trigger ledger_entries_no_update
  before update on public.ledger_entries
  for each row execute function public.ledger_entries_immutable();

drop trigger if exists ledger_entries_no_delete on public.ledger_entries;
create trigger ledger_entries_no_delete
  before delete on public.ledger_entries
  for each row execute function public.ledger_entries_immutable();

-- ---------------------------------------------------------------------------
-- 3. Extend payouts — add method, stage, deterministic reference
-- ---------------------------------------------------------------------------
alter table public.payouts
  add column if not exists method text default 'direct_split'
    check (method is null or method in ('direct_split', 'transfer')),
  add column if not exists stage text,
  add column if not exists reference text;

create unique index if not exists payouts_reference_uidx
  on public.payouts (reference) where reference is not null;

-- ---------------------------------------------------------------------------
-- 4. rate_settings — versioned, effective-dated, admin_super only
--    Accounts: booking_funds, processor_fees, platform_commission,
--              vat_payable, vendor_payable, vendor_paid, refunds
-- ---------------------------------------------------------------------------
create table if not exists public.rate_settings (
  id              uuid primary key default gen_random_uuid(),
  effective_from  timestamptz not null default timezone('utc', now()),
  commission_pct  numeric(5,2) not null default 10
    check (commission_pct >= 0 and commission_pct <= 100),
  vat_enabled     boolean not null default false,
  vat_pct         numeric(5,2) not null default 7.5
    check (vat_pct >= 0 and vat_pct <= 100),
  vat_applies_to  text not null default 'commission'
    check (vat_applies_to = 'commission'),
  prices_include_vat boolean not null default false,
  processor_fee_bearer text not null default 'platform'
    check (processor_fee_bearer in ('platform', 'vendor', 'buyer')),
  processor_fee_minor integer not null default 0 check (processor_fee_minor >= 0),
  -- Inspection fee: what fraction goes to the platform upfront (default 50 %)
  insp_fee_platform_share_pct numeric(5,2) not null default 50
    check (insp_fee_platform_share_pct >= 0 and insp_fee_platform_share_pct <= 100),
  -- Inspection fee: what fraction is credited toward the job price (default 100 %)
  insp_fee_credit_pct numeric(5,2) not null default 100
    check (insp_fee_credit_pct >= 0 and insp_fee_credit_pct <= 100),
  note            text not null default '',
  created_at      timestamptz not null default timezone('utc', now()),
  created_by      uuid references public.profiles (id) on delete set null
);

create unique index if not exists rate_settings_effective_from_uidx
  on public.rate_settings (effective_from);

alter table public.rate_settings enable row level security;

drop policy if exists rate_settings_admin_read on public.rate_settings;
create policy rate_settings_admin_read on public.rate_settings
  for select to authenticated using (public.is_admin());

drop policy if exists rate_settings_service on public.rate_settings;
create policy rate_settings_service on public.rate_settings
  for all to service_role using (true) with check (true);

grant select on public.rate_settings to authenticated;
grant select, insert, update, delete on public.rate_settings to service_role;

-- Seed the first row (back-dated one second so it is immediately effective).
insert into public.rate_settings (
  effective_from, commission_pct, vat_enabled, vat_pct, note
) values (
  timezone('utc', now()) - interval '1 second', 10, false, 7.5,
  'Initial rate settings (Phase 12 migration)'
)
on conflict (effective_from) do nothing;

-- ---------------------------------------------------------------------------
-- 5. get_active_rate_settings() — returns the row in effect right now
-- ---------------------------------------------------------------------------
create or replace function public.get_active_rate_settings()
returns public.rate_settings
language sql stable security definer
set search_path = public
as $$
  select * from public.rate_settings
  where effective_from <= timezone('utc', now())
  order by effective_from desc
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- 6. admin_update_rate_settings(patch jsonb) — admin_super only
--    Creates a new rate_settings row; audits the change; notifies admin_super.
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_rate_settings(
  p_patch         jsonb,
  p_effective_from timestamptz default null,
  p_note          text default ''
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
    coalesce((p_patch->>'insp_fee_platform_share_pct')::numeric, v_old.insp_fee_platform_share_pct),
    coalesce((p_patch->>'insp_fee_credit_pct')::numeric,       v_old.insp_fee_credit_pct),
    coalesce( p_patch->>'note',                                p_note),
    v_uid
  )
  returning id into v_new_id;

  -- Audit the change with old and new values.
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

  -- Notify admin_super (event 20: rate settings changed) via notify_admins.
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
-- 7. admin_get_rate_settings_history() — read-only for any admin
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_rate_settings_history(
  p_limit integer default 50
)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_agg(r order by r.effective_from desc)
  from (
    select rs.*,
           p.display_name as created_by_name
    from public.rate_settings rs
    left join public.profiles p on p.id = rs.created_by
    order by rs.effective_from desc
    limit p_limit
  ) r;
$$;

grant execute on function public.admin_get_rate_settings_history(integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 8. split_payment() — pure computation, immutable, no side-effects
--    Rounding: round half up (floor(x + 0.5)). Remainder goes to vendor.
--
--    p_amount_minor          : payment amount (kobo)
--    p_purpose               : payment purpose
--    p_settings              : rate_settings row serialised as jsonb
--    p_credited_commission   : commission already collected from a prior payment
--                              (for inspection_balance only)
--    p_full_job_price_minor  : full job price in kobo
--                              (for inspection_balance commission calculation)
--
--    Returns jsonb with keys:
--      amount_minor, processor_fee_minor, commission_minor, vat_minor,
--      vendor_amount_minor, platform_net_minor,
--      commission_pct, vat_pct, vat_enabled, fee_bearer
-- ---------------------------------------------------------------------------
create or replace function public.split_payment(
  p_amount_minor          integer,
  p_purpose               text,
  p_settings              jsonb,
  p_credited_commission   integer default 0,
  p_full_job_price_minor  integer default null
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_commission_pct           numeric;
  v_vat_enabled              boolean;
  v_vat_pct                  numeric;
  v_prices_include_vat       boolean;
  v_fee_bearer               text;
  v_processor_fee            integer;
  v_insp_platform_share_pct  numeric;
  v_commission               integer;
  v_vat                      integer;
  v_vendor_amount            integer;
  v_total_commission         integer;
  v_processor_vendor_borne   integer;
  v_processor_platform_borne integer;
begin
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'split_payment: amount_minor must be a positive integer'
      using errcode = '22023';
  end if;
  if p_settings is null then
    raise exception 'split_payment: settings snapshot is required'
      using errcode = '22023';
  end if;

  v_commission_pct          := coalesce((p_settings->>'commission_pct')::numeric, 10);
  v_vat_enabled             := coalesce((p_settings->>'vat_enabled')::boolean, false);
  v_vat_pct                 := coalesce((p_settings->>'vat_pct')::numeric, 7.5);
  v_prices_include_vat      := coalesce((p_settings->>'prices_include_vat')::boolean, false);
  v_fee_bearer              := coalesce(p_settings->>'processor_fee_bearer', 'platform');
  v_processor_fee           := coalesce((p_settings->>'processor_fee_minor')::integer, 0);
  v_insp_platform_share_pct := coalesce((p_settings->>'insp_fee_platform_share_pct')::numeric, 50);

  v_processor_vendor_borne   := case when v_fee_bearer = 'vendor'   then v_processor_fee else 0 end;
  v_processor_platform_borne := case when v_fee_bearer = 'platform' then v_processor_fee else 0 end;

  -- Commission and VAT by purpose.
  if p_purpose = 'inspection_fee' then
    -- Platform takes insp_fee_platform_share_pct of the fee; no VAT on inspection fee.
    v_commission := floor(p_amount_minor * v_insp_platform_share_pct / 100.0 + 0.5)::integer;
    v_vat        := 0;
    v_vendor_amount := p_amount_minor - v_commission - v_processor_vendor_borne;

  elsif p_purpose = 'inspection_balance' then
    -- Commission is on the full job price; subtract what was already collected from the fee.
    if p_full_job_price_minor is null then
      raise exception 'split_payment: full_job_price_minor is required for inspection_balance'
        using errcode = '22023';
    end if;
    v_total_commission := floor(p_full_job_price_minor * v_commission_pct / 100.0 + 0.5)::integer;
    v_commission := greatest(0, v_total_commission - coalesce(p_credited_commission, 0));
    v_vat := case when v_vat_enabled
                  then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                  else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - v_vat - v_processor_vendor_borne;

  elsif p_purpose in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan') then
    -- Platform revenue: full amount goes to platform, no vendor share.
    if v_vat_enabled and v_prices_include_vat then
      -- VAT already embedded in price: extract it.
      v_vat        := floor(p_amount_minor * v_vat_pct / (100.0 + v_vat_pct) + 0.5)::integer;
      v_commission := p_amount_minor - v_vat;
    elsif v_vat_enabled then
      v_commission := p_amount_minor;
      v_vat        := floor(p_amount_minor * v_vat_pct / 100.0 + 0.5)::integer;
    else
      v_commission := p_amount_minor;
      v_vat        := 0;
    end if;
    v_vendor_amount := 0;

  else
    -- service_payment, change_order, booking_fee, and all other purposes.
    v_commission := floor(p_amount_minor * v_commission_pct / 100.0 + 0.5)::integer;
    v_vat := case when v_vat_enabled
                  then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                  else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - v_vat - v_processor_vendor_borne;
  end if;

  if v_vendor_amount < 0 then
    raise exception 'split_payment: vendor_amount_minor is negative — commission/VAT/fees exceed payment'
      using errcode = '22023';
  end if;

  return jsonb_build_object(
    'amount_minor',        p_amount_minor,
    'processor_fee_minor', v_processor_fee,
    'commission_minor',    v_commission,
    'vat_minor',           v_vat,
    'vendor_amount_minor', v_vendor_amount,
    'platform_net_minor',  v_commission - v_processor_platform_borne,
    'fee_bearer',          v_fee_bearer,
    'commission_pct',      v_commission_pct,
    'vat_pct',             v_vat_pct,
    'vat_enabled',         v_vat_enabled
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. assert_ledger_group_balanced(entry_group_id) — call after inserting a group
-- ---------------------------------------------------------------------------
create or replace function public.assert_ledger_group_balanced(p_group_id uuid)
returns void
language plpgsql
as $$
declare
  v_sum_debit  bigint;
  v_sum_credit bigint;
begin
  select
    coalesce(sum(debit_minor), 0),
    coalesce(sum(credit_minor), 0)
  into v_sum_debit, v_sum_credit
  from public.ledger_entries
  where entry_group_id = p_group_id;

  if v_sum_debit <> v_sum_credit then
    raise exception 'ledger_unbalanced: group % has debit=% credit=%',
      p_group_id, v_sum_debit, v_sum_credit
      using errcode = '23000';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. write_payment_ledger_group(payment_id, ...) — idempotent
--     Computes the split from active rate settings, stamps snapshot columns on
--     the payment row, writes double-entry ledger entries, and queues a payout.
--     For inspection_balance pass p_credited_commission and p_full_job_price.
-- ---------------------------------------------------------------------------
create or replace function public.write_payment_ledger_group(
  p_payment_id            uuid,
  p_credited_commission   integer default 0,
  p_full_job_price_minor  integer default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_pay        public.payments;
  v_rate       public.rate_settings;
  v_settings   jsonb;
  v_split      jsonb;
  v_group_id   uuid := gen_random_uuid();
  v_payout_id  uuid;
  v_ref        text;
begin
  -- Lock the payment row to prevent concurrent writes.
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  if v_pay.status <> 'paid' then
    raise exception 'payment_not_paid: status is %', v_pay.status using errcode = '23000';
  end if;

  -- Idempotent: if ledger already written for this payment, return existing group.
  if exists (
    select 1 from public.ledger_entries
    where payment_id = p_payment_id and entry_group_id is not null
    limit 1
  ) then
    select entry_group_id into v_group_id
    from public.ledger_entries
    where payment_id = p_payment_id and entry_group_id is not null
    limit 1;
    return jsonb_build_object('entry_group_id', v_group_id, 'idempotent', true);
  end if;

  -- Get the active rate settings.
  select * into v_rate from public.get_active_rate_settings();
  if not found then
    raise exception 'rate_settings_missing' using errcode = '23000';
  end if;
  v_settings := row_to_json(v_rate)::jsonb;

  -- Compute the split.
  v_split := public.split_payment(
    v_pay.amount_minor,
    v_pay.purpose,
    v_settings,
    p_credited_commission,
    p_full_job_price_minor
  );

  -- Stamp snapshot columns on the payment.
  update public.payments
  set
    commission_pct_snapshot = (v_split->>'commission_pct')::numeric,
    vat_pct_snapshot        = (v_split->>'vat_pct')::numeric,
    commission_minor        = (v_split->>'commission_minor')::integer,
    vat_minor               = (v_split->>'vat_minor')::integer,
    vendor_amount_minor     = (v_split->>'vendor_amount_minor')::integer,
    processor_fee_minor     = (v_split->>'processor_fee_minor')::integer
  where id = p_payment_id;

  -- Write double-entry ledger group.
  -- Debit: booking_funds (money received from buyer).
  insert into public.ledger_entries (
    entry_group_id, payment_id, booking_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group_id, p_payment_id, v_pay.booking_id, 'booking_funds',
    'debit', v_pay.amount_minor, v_pay.amount_minor, 0, 'NGN', 'recv', 'Payment received'
  );

  -- Credit: platform_commission.
  if (v_split->>'platform_net_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_pay.booking_id, 'platform_commission',
      'credit', (v_split->>'platform_net_minor')::integer, 0, (v_split->>'platform_net_minor')::integer, 'NGN', 'commission', 'Platform commission'
    );
  end if;

  -- Credit: processor_fees (the fee that processor charges, borne by platform or vendor).
  if (v_split->>'processor_fee_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_pay.booking_id, 'processor_fees',
      'credit', (v_split->>'processor_fee_minor')::integer, 0, (v_split->>'processor_fee_minor')::integer, 'NGN', 'proc_fee', 'Processor fee'
    );
  end if;

  -- Credit: vat_payable.
  if (v_split->>'vat_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_pay.booking_id, 'vat_payable',
      'credit', (v_split->>'vat_minor')::integer, 0, (v_split->>'vat_minor')::integer, 'NGN', 'vat', 'VAT on commission'
    );
  end if;

  -- Credit: vendor_payable (only for booking purposes, not plan/credit).
  if (v_split->>'vendor_amount_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_pay.booking_id, 'vendor_payable',
      'credit', (v_split->>'vendor_amount_minor')::integer, 0, (v_split->>'vendor_amount_minor')::integer, 'NGN', 'vendor', 'Vendor payable'
    );
  end if;

  -- Verify the group balances (sum debit = sum credit).
  perform public.assert_ledger_group_balanced(v_group_id);

  -- Create a payout row (released by Prompt 132 logic).
  if v_pay.vendor_profile_id is not null
    and (v_split->>'vendor_amount_minor')::integer > 0
  then
    v_ref := 'PAY-' || v_pay.booking_id::text || '-'
           || regexp_replace(v_pay.purpose, '[^a-z0-9]', '', 'g');
    insert into public.payouts (
      vendor_profile_id, payment_id, booking_id,
      amount_minor, currency, status, method, stage, reference
    ) values (
      v_pay.vendor_profile_id, p_payment_id, v_pay.booking_id,
      (v_split->>'vendor_amount_minor')::integer,
      'NGN', 'pending', 'direct_split', v_pay.purpose, v_ref
    )
    on conflict (reference) where reference is not null do nothing
    returning id into v_payout_id;
  end if;

  return jsonb_build_object(
    'entry_group_id',      v_group_id,
    'split',               v_split,
    'payout_id',           v_payout_id,
    'idempotent',          false
  );
end;
$$;

grant execute on function public.write_payment_ledger_group(uuid, integer, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- 11. get_payment_receipt(payment_id) — buyer-readable receipt
-- ---------------------------------------------------------------------------
create or replace function public.get_payment_receipt(p_payment_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_pay  public.payments;
  v_vat  integer;
begin
  select * into v_pay
  from public.payments
  where id = p_payment_id;

  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  -- Access: buyer, vendor on this payment, or admin.
  if v_pay.buyer_user_id <> v_uid
    and not public.is_admin()
    and not exists (
      select 1 from public.vendor_profiles vp
      where vp.id = v_pay.vendor_profile_id and vp.user_id = v_uid
    )
  then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  v_vat := coalesce(v_pay.vat_minor, 0);

  return jsonb_build_object(
    'receipt_number',    coalesce(v_pay.receipt_number, v_pay.id::text),
    'purpose',           v_pay.purpose,
    'purpose_label',     case v_pay.purpose
                           when 'inspection_fee'     then 'Inspection fee'
                           when 'inspection_balance' then 'Job balance'
                           when 'service_payment'    then 'Service payment'
                           when 'change_order'       then 'Extra work'
                           when 'buyer_starter'      then 'Starter pass'
                           when 'vendor_pro'         then 'Vendor Pro plan'
                           when 'credit_topup'       then 'Credit top-up'
                           else 'Payment'
                         end,
    'amount_minor',      v_pay.amount_minor,
    'commission_minor',  coalesce(v_pay.commission_minor, 0),
    'vat_minor',         v_vat,
    'vat_line',          case when v_vat > 0
                           then jsonb_build_object('label', 'VAT 7.5%', 'amount_minor', v_vat)
                           else null end,
    'vendor_amount_minor', coalesce(v_pay.vendor_amount_minor, 0),
    'currency',          v_pay.currency,
    'status',            v_pay.status,
    'paid_at',           v_pay.paid_at,
    'reference',         coalesce(v_pay.tx_ref, v_pay.provider_ref, v_pay.id::text),
    'provider',          v_pay.provider
  );
end;
$$;

grant execute on function public.get_payment_receipt(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. get_vendor_earnings_statement(vendor_profile_id, from_date, to_date)
-- ---------------------------------------------------------------------------
create or replace function public.get_vendor_earnings_statement(
  p_vendor_profile_id uuid,
  p_from              timestamptz default null,
  p_to                timestamptz default null
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  -- Access: the vendor themselves or admin.
  if not public.is_admin()
    and not exists (
      select 1 from public.vendor_profiles vp
      where vp.id = p_vendor_profile_id and vp.user_id = v_uid
    )
  then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  return (
    select jsonb_agg(row order by row.paid_at desc)
    from (
      select
        py.id               as payment_id,
        py.purpose,
        case py.purpose
          when 'inspection_fee'     then 'Inspection fee'
          when 'inspection_balance' then 'Job balance'
          when 'service_payment'    then 'Service payment'
          when 'change_order'       then 'Extra work'
          else 'Payment'
        end                 as purpose_label,
        py.amount_minor     as gross_minor,
        coalesce(py.commission_minor, 0) as commission_minor,
        coalesce(py.vat_minor, 0)        as vat_on_commission_minor,
        coalesce(py.processor_fee_minor, 0) as processor_fee_minor,
        coalesce(py.vendor_amount_minor, 0) as net_minor,
        py.paid_at,
        py.currency,
        po.status           as payout_status,
        po.paid_at          as payout_paid_at,
        po.reference        as payout_reference
      from public.payments py
      left join public.payouts po
        on po.payment_id = py.id and po.vendor_profile_id = p_vendor_profile_id
      where py.vendor_profile_id = p_vendor_profile_id
        and py.status = 'paid'
        and (p_from is null or py.paid_at >= p_from)
        and (p_to   is null or py.paid_at <  p_to)
    ) row
  );
end;
$$;

grant execute on function public.get_vendor_earnings_statement(uuid, timestamptz, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 13. admin_revenue_report(period, from_date, to_date) — admin read-only
--     Returns aggregated revenue, commission, VAT, vendor payable, refunds.
-- ---------------------------------------------------------------------------
create or replace function public.admin_revenue_report(
  p_period text default 'monthly',   -- 'daily' or 'monthly'
  p_from   date default null,
  p_to     date default null
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_trunc text;
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_trunc := case p_period when 'daily' then 'day' else 'month' end;

  return (
    select jsonb_agg(row order by row.period desc)
    from (
      select
        date_trunc(v_trunc, py.paid_at at time zone 'Africa/Lagos')::date  as period,
        count(*)                                                            as payment_count,
        sum(py.amount_minor)                                                as gross_minor,
        sum(coalesce(py.commission_minor, 0))                              as commission_minor,
        sum(coalesce(py.vat_minor, 0))                                     as vat_minor,
        sum(coalesce(py.vendor_amount_minor, 0))                           as vendor_payable_minor,
        sum(coalesce(py.processor_fee_minor, 0))                           as processor_fees_minor,
        coalesce(sum(case when py.status = 'refunded'
                          then py.amount_minor else 0 end), 0)             as refunded_minor,
        py.currency
      from public.payments py
      where py.status in ('paid', 'refunded')
        and (p_from is null or py.paid_at::date >= p_from)
        and (p_to   is null or py.paid_at::date <  p_to)
      group by date_trunc(v_trunc, py.paid_at at time zone 'Africa/Lagos'), py.currency
    ) row
  );
end;
$$;

grant execute on function public.admin_revenue_report(text, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 14. admin_vat_summary(from_date, to_date) — VAT payable by period, with CSV export
-- ---------------------------------------------------------------------------
create or replace function public.admin_vat_summary(
  p_from date default null,
  p_to   date default null
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'rows', (
      select jsonb_agg(row order by row.period desc)
      from (
        select
          date_trunc('month', py.paid_at at time zone 'Africa/Lagos')::date as period,
          sum(coalesce(py.vat_minor, 0))                                    as vat_collected_minor,
          count(case when coalesce(py.vat_minor, 0) > 0 then 1 end)        as payments_with_vat,
          py.currency
        from public.payments py
        where py.status = 'paid'
          and (p_from is null or py.paid_at::date >= p_from)
          and (p_to   is null or py.paid_at::date <  p_to)
        group by date_trunc('month', py.paid_at at time zone 'Africa/Lagos'), py.currency
      ) row
    ),
    'total_vat_minor', (
      select coalesce(sum(py.vat_minor), 0)
      from public.payments py
      where py.status = 'paid'
        and (p_from is null or py.paid_at::date >= p_from)
        and (p_to   is null or py.paid_at::date <  p_to)
    )
  );
end;
$$;

grant execute on function public.admin_vat_summary(date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 15. admin_ledger_integrity_check() — flag unbalanced groups or missing entries
-- ---------------------------------------------------------------------------
create or replace function public.admin_ledger_integrity_check()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_unbalanced jsonb;
  v_no_ledger  jsonb;
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  -- Unbalanced entry groups.
  select jsonb_agg(g)
  into v_unbalanced
  from (
    select entry_group_id,
           sum(debit_minor)  as sum_debit,
           sum(credit_minor) as sum_credit
    from public.ledger_entries
    where entry_group_id is not null
    group by entry_group_id
    having sum(debit_minor) <> sum(credit_minor)
  ) g;

  -- Paid payments with no ledger entries.
  select jsonb_agg(p)
  into v_no_ledger
  from (
    select py.id, py.purpose, py.amount_minor, py.paid_at
    from public.payments py
    where py.status = 'paid'
      and py.purpose not in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan')
      and not exists (
        select 1 from public.ledger_entries le
        where le.payment_id = py.id and le.entry_group_id is not null
      )
    order by py.paid_at desc
    limit 100
  ) p;

  return jsonb_build_object(
    'unbalanced_groups',           coalesce(v_unbalanced, '[]'::jsonb),
    'unbalanced_count',            jsonb_array_length(coalesce(v_unbalanced, '[]'::jsonb)),
    'payments_missing_ledger',     coalesce(v_no_ledger, '[]'::jsonb),
    'payments_missing_count',      jsonb_array_length(coalesce(v_no_ledger, '[]'::jsonb)),
    'integrity_ok',                (
      jsonb_array_length(coalesce(v_unbalanced, '[]'::jsonb)) = 0
      and jsonb_array_length(coalesce(v_no_ledger, '[]'::jsonb)) = 0
    )
  );
end;
$$;

grant execute on function public.admin_ledger_integrity_check() to authenticated;

-- ---------------------------------------------------------------------------
-- 16. Vendor VAT fields (VAT on vendor's own sales is the vendor's business;
--     AskAlert calculates VAT only on its own commission — per Phase 12 doc)
-- ---------------------------------------------------------------------------
alter table public.vendor_profiles
  add column if not exists vat_registered boolean not null default false,
  add column if not exists vat_number text check (vat_number is null or char_length(vat_number) <= 50);

comment on column public.vendor_profiles.vat_registered is
  'Whether the vendor is VAT-registered. Stored but not applied by AskAlert — confirm treatment with accountant before launch.';
comment on column public.vendor_profiles.vat_number is
  'Vendor VAT registration number. Stored only; AskAlert does not apply vendor VAT.';

-- ---------------------------------------------------------------------------
-- 17. Notification templates — events 13 (refund) and rate-settings change (20)
-- ---------------------------------------------------------------------------
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  -- 13. Refund issued to buyer
  ('payment.refund', null,
   'Refund issued',
   'A refund of {{amount}} is on its way. Reference: {{reference}}.',
   '/app/invoices/',
   '["in_app","push","whatsapp"]'::jsonb,
   'askalert_refund'),

  -- 20 (rate settings). Rate settings changed — admin_super only.
  ('admin.rate_settings_changed', null,
   'Rate settings updated',
   '{{changed_by}} updated rate settings effective {{effective_from}}.',
   '/admin/settings/rates/',
   '["admin_bell"]'::jsonb,
   null)

on conflict (event_key) do update
  set title_tmpl  = excluded.title_tmpl,
      body_tmpl   = excluded.body_tmpl,
      deep_link   = excluded.deep_link,
      channels    = excluded.channels,
      wa_template = excluded.wa_template;

-- ---------------------------------------------------------------------------
-- 18. Plan/credit price defaults in app_settings (if not already set)
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values
  ('plan_prices', jsonb_build_object(
    'buyer_starter', jsonb_build_object('amount_minor', 150000, 'currency', 'NGN', 'duration_days', 30),
    'vendor_pro',    jsonb_build_object('amount_minor', 300000, 'currency', 'NGN', 'duration_days', 30)
  )),
  ('credit_packs', jsonb_build_object(
    'pack_1000',  jsonb_build_object('amount_minor', 100000,  'credits', 1000, 'currency', 'NGN'),
    'pack_5000',  jsonb_build_object('amount_minor', 500000,  'credits', 5000, 'currency', 'NGN'),
    'pack_10000', jsonb_build_object('amount_minor', 1000000, 'credits', 10000, 'currency', 'NGN')
  ))
on conflict (key) do nothing;
