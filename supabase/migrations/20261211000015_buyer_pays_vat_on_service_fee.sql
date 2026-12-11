-- =============================================================================
-- The buyer pays the VAT on the AskAlert service fee, on top of the stage amount.
--  * rate_settings.buyer_pays_booking_vat (default on) is edited in admin Rates & Fees.
--    It only has an effect while VAT is enabled. Turned off, VAT is taken from the vendor's share
--    as before and the buyer's total is the stage amount.
--  * payments.amount_minor stays the amount charged (stage amount + VAT). payments.base_minor is
--    the stage amount; the booking logic that needs the stage amount (fee credit, ledger split)
--    uses it.
--  * The vendor receives the stage amount less commission; the VAT is paid by the buyer.
-- Down: supabase/rollbacks/20261211000015_buyer_pays_vat_on_service_fee.down.sql
-- =============================================================================

alter table public.rate_settings
  add column if not exists buyer_pays_booking_vat boolean not null default true;
alter table public.payments
  add column if not exists base_minor integer check (base_minor is null or base_minor > 0);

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
  v_buyer_vat                boolean;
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
  -- Booking payments: when on, the buyer pays the VAT on top of the stage amount; it is not taken from the vendor.
  v_buyer_vat := v_vat_enabled
                 and coalesce((p_settings->>'buyer_pays_booking_vat')::boolean, false)
                 and p_purpose not in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan');

  v_processor_vendor_borne   := case when v_fee_bearer = 'vendor'   then v_processor_fee else 0 end;
  v_processor_platform_borne := case when v_fee_bearer = 'platform' then v_processor_fee else 0 end;

  -- Commission and VAT by purpose.
  if p_purpose = 'inspection_fee' then
    -- Platform takes insp_fee_platform_share_pct of the fee. VAT is charged on that commission only.
    v_commission := floor(p_amount_minor * v_insp_platform_share_pct / 100.0 + 0.5)::integer;
    v_vat        := case when v_vat_enabled
                         then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                         else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;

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
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;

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
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;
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
    'vat_enabled',         v_vat_enabled,
    'vat_on_top',          v_buyer_vat,
    'gross_minor',         p_amount_minor + case when v_buyer_vat then v_vat else 0 end
  );
end;
$$;

create or replace function public.write_payment_ledger_group(
  p_payment_id            uuid,
  p_credited_commission   integer default 0,
  p_full_job_price_minor  integer default null
)
returns jsonb
language plpgsql
security definer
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
  v_booking_id uuid;
  v_credited   integer := coalesce(p_credited_commission, 0);
  v_full_job   integer := p_full_job_price_minor;
  v_stage      text;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  if v_pay.status <> 'paid' then
    raise exception 'payment_not_paid: status is %', v_pay.status using errcode = '23000';
  end if;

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

  v_booking_id := coalesce(
    v_pay.booking_id,
    (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id)
  );

  -- The balance after a visit: commission is on the full job price, less what the
  -- fee's platform share already took.
  if v_pay.purpose in ('inspection_balance', 'job_balance') and v_booking_id is not null then
    if v_full_job is null then
      select b.job_price_minor into v_full_job from public.bookings b where b.id = v_booking_id;
    end if;
    if coalesce(p_credited_commission, 0) = 0 then
      select coalesce(sum(p.commission_minor), 0)::integer into v_credited
        from public.payments p
       where p.purpose = 'inspection_fee' and p.status in ('paid', 'refunded', 'partially_refunded')
         and (p.booking_id = v_booking_id
              or p.inspection_booking_id = (select b.inspection_booking_id from public.bookings b where b.id = v_booking_id));
    end if;
  end if;

  select * into v_rate from public.get_active_rate_settings();
  if not found then
    raise exception 'rate_settings_missing' using errcode = '23000';
  end if;
  v_settings := row_to_json(v_rate)::jsonb;

  v_split := public.split_payment(
    coalesce(v_pay.base_minor, v_pay.amount_minor),
    case when v_pay.purpose = 'job_balance' then 'inspection_balance' else v_pay.purpose end,
    v_settings,
    v_credited,
    v_full_job
  );

  update public.payments
  set
    commission_pct_snapshot = (v_split->>'commission_pct')::numeric,
    vat_pct_snapshot        = (v_split->>'vat_pct')::numeric,
    commission_minor        = (v_split->>'commission_minor')::integer,
    vat_minor               = (v_split->>'vat_minor')::integer,
    vendor_amount_minor     = (v_split->>'vendor_amount_minor')::integer,
    processor_fee_minor     = (v_split->>'processor_fee_minor')::integer
  where id = p_payment_id;

  insert into public.ledger_entries (
    entry_group_id, payment_id, booking_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group_id, p_payment_id, v_booking_id, 'booking_funds',
    'debit', v_pay.amount_minor, v_pay.amount_minor, 0, 'NGN', 'recv', 'Payment received'
  );

  if (v_split->>'platform_net_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_booking_id, 'platform_commission',
      'credit', (v_split->>'platform_net_minor')::integer, 0, (v_split->>'platform_net_minor')::integer,
      'NGN', 'commission', 'Platform commission'
    );
  end if;

  if (v_split->>'processor_fee_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_booking_id, 'processor_fees',
      'credit', (v_split->>'processor_fee_minor')::integer, 0, (v_split->>'processor_fee_minor')::integer,
      'NGN', 'proc_fee', 'Processor fee'
    );
  end if;

  if (v_split->>'vat_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_booking_id, 'vat_payable',
      'credit', (v_split->>'vat_minor')::integer, 0, (v_split->>'vat_minor')::integer,
      'NGN', 'vat', 'VAT on commission'
    );
  end if;

  if (v_split->>'vendor_amount_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_booking_id, 'vendor_payable',
      'credit', (v_split->>'vendor_amount_minor')::integer, 0, (v_split->>'vendor_amount_minor')::integer,
      'NGN', 'vendor', 'Vendor payable'
    );
  end if;

  perform public.assert_ledger_group_balanced(v_group_id);

  -- The payout row exists from now; it is released later (see release rules).
  if v_pay.vendor_profile_id is not null
     and (v_split->>'vendor_amount_minor')::integer > 0
  then
    v_stage := case when v_pay.purpose = 'change_order'
                    then 'change_order_' || substr(replace(v_pay.id::text, '-', ''), 1, 8)
                    else regexp_replace(v_pay.purpose, '[^a-z0-9_]', '', 'g') end;
    v_ref := 'PAY-' || coalesce(v_booking_id::text, v_pay.id::text) || '-' || v_stage;
    insert into public.payouts (
      vendor_profile_id, payment_id, booking_id,
      amount_minor, currency, status, method, stage, reference
    ) values (
      v_pay.vendor_profile_id, p_payment_id, v_booking_id,
      (v_split->>'vendor_amount_minor')::integer,
      'NGN', 'pending', 'direct_split', v_stage, v_ref
    )
    on conflict (reference) where reference is not null do nothing
    returning id into v_payout_id;
  end if;

  return jsonb_build_object(
    'entry_group_id', v_group_id,
    'split',          v_split,
    'payout_id',      v_payout_id,
    'idempotent',     false
  );
end;
$$;

create or replace function public.create_booking_payment(
  p_booking_id      uuid,
  p_purpose         text,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_b        public.bookings;
  v_quote    jsonb;
  v_amount   integer;
  v_settings public.payment_provider_settings;
  v_existing public.payments;
  v_key      text;
  v_tx_ref   text;
  v_id       uuid;
  v_meta     jsonb := '{}'::jsonb;
  v_rates    public.rate_settings;
  v_split    jsonb;
  v_credit_c integer := 0;
  v_vat      integer := 0;
  v_pay_no   text;
  v_hours    integer := 24;
  v_expires  timestamptz;
  v_vendor   text;
  v_for      text;
  v_snapshot jsonb;
  v_gross    integer;
  v_on_top   boolean := false;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_purpose not in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order') then
    raise exception 'unsupported_purpose' using errcode = '22023';
  end if;

  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_quote := public.booking_payment_quote(v_b, p_purpose);
  if not coalesce((v_quote->>'ok')::boolean, false) then
    -- A stage that is already paid is reported as such, not as "not allowed".
    if exists (
      select 1 from public.payments p
       where p.purpose = p_purpose and p.status = 'paid'
         and (p.booking_id = v_b.id
              or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id))
         and p_purpose <> 'change_order'
    ) then
      raise exception 'already_paid' using errcode = '22023';
    end if;
    raise exception '%', coalesce(v_quote->>'error', 'payment_not_allowed_now') using errcode = '22023';
  end if;

  v_amount := (v_quote->>'amount_minor')::integer;
  if v_quote ? 'change_id' then
    v_meta := jsonb_build_object('change_id', v_quote->>'change_id');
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
        'payment_id', v_existing.id, 'tx_ref', v_existing.tx_ref, 'status', v_existing.status,
        'amount_minor', v_existing.amount_minor, 'currency', v_existing.currency,
        'purpose', v_existing.purpose, 'label', v_quote->>'label',
        'sandbox', v_settings.sandbox, 'checkout_url', v_existing.checkout_url,
        'idempotent', true);
    end if;
  end if;

  -- An unpaid invoice past its expiry is closed so a fresh one can be made.
  update public.payments p
     set status = 'cancelled', cancelled_at = timezone('utc', now()),
         failed_reason = 'expired', updated_at = timezone('utc', now())
   where p.purpose = p_purpose
     and p.status in ('pending', 'pending_payment', 'draft')
     and p.expires_at is not null and p.expires_at <= timezone('utc', now())
     and (p.booking_id = v_b.id
          or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id));

  -- One open payment per stage: return it instead of creating another.
  select * into v_existing
    from public.payments p
   where p.purpose = p_purpose
     and p.status in ('pending', 'pending_payment', 'draft', 'processing')
     and (p.booking_id = v_b.id
          or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id))
     and (p_purpose <> 'change_order' or p.meta->>'change_id' = v_quote->>'change_id')
   order by p.created_at desc
   limit 1;
  if found then
    if coalesce(v_existing.base_minor, v_existing.amount_minor) = v_amount then
      return jsonb_build_object(
        'payment_id', v_existing.id, 'tx_ref', v_existing.tx_ref, 'status', v_existing.status,
        'amount_minor', v_existing.amount_minor, 'currency', v_existing.currency,
        'purpose', v_existing.purpose, 'label', v_quote->>'label',
        'sandbox', v_settings.sandbox, 'checkout_url', v_existing.checkout_url,
        'idempotent', true);
    end if;
    -- The price changed since it was created: the old link must not be used.
    update public.payments
       set status = 'cancelled', cancelled_at = timezone('utc', now()),
           failed_reason = 'amount_changed', updated_at = timezone('utc', now())
     where id = v_existing.id;
  end if;

  -- The invoice the buyer sees: same shape as a plan invoice. AskAlert VAT is charged on the
  -- AskAlert commission only, and comes out of the vendor share, so the buyer total is unchanged.
  v_rates := public.get_active_rate_settings();
  select coalesce(sum(p.commission_minor), 0)::integer into v_credit_c
    from public.payments p
   where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
     and (p.booking_id = v_b.id
          or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id));
  v_split := public.split_payment(v_amount, p_purpose, row_to_json(v_rates)::jsonb,
    case when p_purpose = 'inspection_balance' then v_credit_c else 0 end,
    case when p_purpose = 'inspection_balance' then v_b.job_price_minor else null end);
  v_vat := coalesce((v_split->>'vat_minor')::integer, 0);
  v_on_top := coalesce((v_split->>'vat_on_top')::boolean, false);
  v_gross := v_amount + case when v_on_top then v_vat else 0 end;
  begin
    select (value #>> '{}')::integer into v_hours
      from public.app_settings where key = 'payment.service_payment_expiry_hours';
  exception when others then null; end;
  v_expires := timezone('utc', now()) + make_interval(hours => greatest(coalesce(v_hours, 24), 1));
  v_pay_no := public.get_next_pay_number();
  select coalesce(nullif(vp.business_name, ''), vp.display_name) into v_vendor
    from public.vendor_profiles vp where vp.id = v_b.vendor_profile_id;
  v_for := (v_quote->>'label') || case when v_vendor is not null then ' — ' || v_vendor else '' end;
  v_snapshot := jsonb_build_object(
    'purpose',          p_purpose,
    'line_items',       jsonb_build_array(jsonb_build_object(
                          'label', v_quote->>'label', 'unit_minor', v_amount, 'quantity', 1, 'total_minor', v_amount)),
    'subtotal_minor',   v_amount,
    'discount_minor',   0,
    'vat_enabled',      v_rates.vat_enabled,
    'vat_pct',          v_rates.vat_pct,
    'vat_inclusive',    not v_on_top,
    'vat_minor',        v_vat,
    'vat_label',        'VAT on AskAlert service fee',
    'net_minor',        case when v_on_top then v_amount else v_amount - v_vat end,
    'staged_fee_minor', 0,
    'total_minor',      v_gross,
    'currency',         v_b.currency,
    'for_label',        v_for,
    'billed_to_label',  'Your AskAlert account',
    'commission_pct',   (v_split->>'commission_pct')::numeric,
    'commission_minor', (v_split->>'commission_minor')::integer,
    'rates_id',         v_rates.id,
    'computed_at',      timezone('utc', now())
  );

  v_tx_ref := 'aa_bk_' || replace(p_booking_id::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payments (
    booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id,
    provider, purpose, amount_minor, currency, status, description,
    mode, tx_ref, idempotency_key, meta,
    pay_number, breakdown_snapshot, expires_at, net_minor, gross_minor, vat_minor, rates_snapshot
  ) values (
    v_b.id, v_b.inspection_booking_id, v_uid, v_b.vendor_profile_id,
    case when v_settings.sandbox then 'sandbox' else 'flutterwave' end,
    p_purpose, v_gross, v_b.currency, 'pending', v_quote->>'label',
    'DIRECT_SPLIT', v_tx_ref, v_key,
    v_meta || jsonb_build_object('sandbox', v_settings.sandbox, 'stage', v_b.current_stage),
    v_pay_no, v_snapshot, v_expires, case when v_on_top then v_amount else v_amount - v_vat end, v_gross, v_vat, row_to_json(v_rates)::jsonb
  )
  returning id into v_id;
  update public.payments set base_minor = v_amount where id = v_id;

  perform public.booking_write_event(p_booking_id, p_purpose || '_due', 'system', v_amount,
    jsonb_build_object('payment_id', v_id), 'due:' || v_id::text);

  return jsonb_build_object(
    'payment_id', v_id, 'tx_ref', v_tx_ref, 'status', 'pending',
    'amount_minor', v_gross, 'currency', v_b.currency,
    'purpose', p_purpose, 'label', v_quote->>'label',
    'sandbox', v_settings.sandbox, 'checkout_url', null,
    'redirect_url', rtrim(v_settings.redirect_base_url, '/') || '/app/payment/return/?payment=' || v_id::text,
    'idempotent', false);
end;
$$;

-- The stage amount the fee credit is made from, never the VAT on top.
create or replace function public.booking_fee_paid_minor(p_booking_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(coalesce(p.base_minor, p.amount_minor)), 0)::integer
    from public.payments p
    join public.bookings b on b.id = p_booking_id
   where p.purpose = 'inspection_fee'
     and p.status = 'paid'
     and (p.booking_id = b.id
          or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
$$;

create or replace function public.get_payment_invoice(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv   jsonb := public.get_payment_invoice_base(p_payment_id);
  p       public.payments;
  b       public.bookings;
  v_aud   text := v_inv->>'audience';
  v_exp   boolean;
  v_extra jsonb := '[]'::jsonb;
  v_x     jsonb := '{}'::jsonb;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.booking_id is not null then
    select * into b from public.bookings where id = p.booking_id;
  elsif p.inspection_booking_id is not null then
    select * into b from public.bookings where inspection_booking_id = p.inspection_booking_id
     order by created_at desc limit 1;
  end if;

  v_exp := p.status = 'expired'
        or (p.status in ('pending', 'pending_payment', 'draft') and p.expires_at is not null and p.expires_at <= timezone('utc', now()))
        or (p.status = 'cancelled' and p.failed_reason in ('expired', 'amount_changed'));
  v_x := jsonb_build_object('is_expired', coalesce(v_exp, false));

  if b.id is not null then
    v_x := v_x || jsonb_build_object(
      'booking_id',          b.id,
      'job_price_minor',     b.job_price_minor,
      'credited_fee_minor',  b.credited_fee_minor,
      'extra_total_minor',   b.extra_total_minor);
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.id, 'amount_minor', c.amount_minor, 'reason', c.reason, 'status', c.status,
             'decided_at', c.decided_at,
             'approved_by', case when c.decided_by is null then null
                                 when c.decided_by = b.buyer_user_id then 'buyer' else 'admin' end,
             'new_total_minor', coalesce(b.job_price_minor, 0) + coalesce(b.extra_total_minor, 0))
           order by c.created_at), '[]'::jsonb)
      into v_extra
      from public.booking_extra_work c
     where c.booking_id = b.id and c.status in ('approved', 'paid')
       and (p.purpose <> 'change_order' or c.payment_id = p.id or c.payment_id is null);
    v_x := v_x || jsonb_build_object('extra_work', v_extra);
  end if;

  -- What the vendor receives: amount, AskAlert commission and VAT on it as separate lines.
  if v_aud = 'vendor' and p.commission_minor is not null then
    v_x := v_x || jsonb_build_object('vendor_receive', jsonb_build_object(
      'amount_minor',        coalesce(p.base_minor, p.amount_minor),
      'commission_minor',    p.commission_minor,
      -- VAT the buyer paid on top is not taken from the vendor.
      'vat_minor',           case when p.base_minor is not null and p.base_minor < p.amount_minor then 0 else coalesce(p.vat_minor, 0) end,
      'vendor_amount_minor', coalesce(p.vendor_amount_minor, coalesce(p.base_minor, p.amount_minor) - p.commission_minor)));
  end if;
  return v_inv || v_x;
end;
$$;

-- The pre-payment summary carries the VAT line and the total that will be charged.
alter function public.get_booking_payment_summary(uuid, text) rename to get_booking_payment_summary_base;
revoke all on function public.get_booking_payment_summary_base(uuid, text) from public, anon, authenticated;
grant execute on function public.get_booking_payment_summary_base(uuid, text) to service_role;

create or replace function public.get_booking_payment_summary(p_booking_id uuid, p_purpose text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sum   jsonb := public.get_booking_payment_summary_base(p_booking_id, p_purpose);
  v_b     public.bookings;
  v_rates public.rate_settings;
  v_split jsonb;
  v_base  integer;
  v_credit integer := 0;
  v_gross integer;
  v_vat   integer;
begin
  if not coalesce((v_sum->>'ok')::boolean, false) then
    return v_sum;
  end if;
  select * into v_b from public.bookings where id = p_booking_id;
  v_rates := public.get_active_rate_settings();
  v_base := (v_sum->>'total_minor')::integer;
  select coalesce(sum(p.commission_minor), 0)::integer into v_credit
    from public.payments p
   where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
     and (p.booking_id = v_b.id
          or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id));
  v_split := public.split_payment(v_base, p_purpose, row_to_json(v_rates)::jsonb,
    case when p_purpose = 'inspection_balance' then v_credit else 0 end,
    case when p_purpose = 'inspection_balance' then v_b.job_price_minor else null end);
  if not coalesce((v_split->>'vat_on_top')::boolean, false) then
    return v_sum;
  end if;
  v_vat := (v_split->>'vat_minor')::integer;
  v_gross := v_base + v_vat;
  return v_sum || jsonb_build_object(
    'vat_line', jsonb_build_object('label', 'VAT on AskAlert service fee', 'amount_minor', v_vat),
    'lines', (v_sum->'lines') || jsonb_build_array(
      jsonb_build_object('key', 'vat', 'label', 'VAT on AskAlert service fee', 'amount_minor', v_vat)),
    'total_minor', v_gross,
    'total_text', public.format_naira_minor(v_gross));
end;
$$;
revoke all on function public.get_booking_payment_summary(uuid, text) from public, anon;
grant execute on function public.get_booking_payment_summary(uuid, text) to authenticated;

-- The admin switch is saved with the rest of the rate settings.
alter function public.admin_update_rate_settings(jsonb, timestamptz, text) rename to admin_update_rate_settings_base;
revoke all on function public.admin_update_rate_settings_base(jsonb, timestamptz, text) from public, anon, authenticated;
grant execute on function public.admin_update_rate_settings_base(jsonb, timestamptz, text) to service_role;

create or replace function public.admin_update_rate_settings(
  p_patch          jsonb,
  p_effective_from timestamptz default null,
  p_note           text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.rate_settings;
  v_res jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may update rate settings' using errcode = '42501';
  end if;
  select * into v_old from public.get_active_rate_settings();
  v_res := public.admin_update_rate_settings_base(p_patch, p_effective_from, p_note);
  update public.rate_settings
     set buyer_pays_booking_vat = coalesce((p_patch->>'buyer_pays_booking_vat')::boolean, v_old.buyer_pays_booking_vat)
   where id = (v_res->>'id')::uuid;
  return v_res;
end;
$$;
revoke all on function public.admin_update_rate_settings(jsonb, timestamptz, text) from public, anon;
grant execute on function public.admin_update_rate_settings(jsonb, timestamptz, text) to authenticated;
