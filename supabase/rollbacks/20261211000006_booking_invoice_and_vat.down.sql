-- Restores split_payment (no VAT on the inspection fee) and the earlier create_booking_payment.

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
    if v_existing.amount_minor = v_amount then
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

  v_tx_ref := 'aa_bk_' || replace(p_booking_id::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payments (
    booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id,
    provider, purpose, amount_minor, currency, status, description,
    mode, tx_ref, idempotency_key, meta
  ) values (
    v_b.id, v_b.inspection_booking_id, v_uid, v_b.vendor_profile_id,
    case when v_settings.sandbox then 'sandbox' else 'flutterwave' end,
    p_purpose, v_amount, v_b.currency, 'pending', v_quote->>'label',
    'DIRECT_SPLIT', v_tx_ref, v_key,
    v_meta || jsonb_build_object('sandbox', v_settings.sandbox, 'stage', v_b.current_stage)
  )
  returning id into v_id;

  perform public.booking_write_event(p_booking_id, p_purpose || '_due', 'system', v_amount,
    jsonb_build_object('payment_id', v_id), 'due:' || v_id::text);

  return jsonb_build_object(
    'payment_id', v_id, 'tx_ref', v_tx_ref, 'status', 'pending',
    'amount_minor', v_amount, 'currency', v_b.currency,
    'purpose', p_purpose, 'label', v_quote->>'label',
    'sandbox', v_settings.sandbox, 'checkout_url', null,
    'redirect_url', rtrim(v_settings.redirect_base_url, '/') || '/app/payment/return/?payment=' || v_id::text,
    'idempotent', false);
end;
$$;
