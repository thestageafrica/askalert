CREATE OR REPLACE FUNCTION public.create_payment_invoice(p_purpose text, p_ref_ids jsonb DEFAULT '{}'::jsonb, p_mode text DEFAULT 'buyer'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_mode          text := coalesce(nullif(trim(p_mode), ''), 'buyer');
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if v_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode: %', v_mode using errcode = '22023';
  end if;

  if p_purpose not in (
    'buyer_starter','vendor_pro','credit_topup',
    'inspection_fee','inspection_balance',
    'service_payment','booking_fee','change_order','staged_fee'
  ) then
    raise exception 'invalid_purpose: %', p_purpose using errcode = '22023';
  end if;

  -- Purpose / mode guardrails
  if p_purpose = 'buyer_starter' and v_mode <> 'buyer' then
    raise exception 'invalid_mode_for_purpose' using errcode = '22023';
  end if;
  if p_purpose = 'vendor_pro' and v_mode <> 'vendor' then
    raise exception 'invalid_mode_for_purpose' using errcode = '22023';
  end if;

  v_config       := public.purpose_config(p_purpose);
  v_expiry_hours := coalesce((v_config->>'expiry_hours')::integer, 24);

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
    v_description := case when v_mode = 'vendor' then 'Vendor credit top-up' else 'Credit top-up' end;
    v_for_label   := case
      when v_mode = 'vendor' then 'Credit top-up — added to your vendor wallet'
      else 'Credit top-up — added to your AskAlert wallet'
    end;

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
      select ib.vendor_profile_id, b.total_minor
        into v_vendor_id, v_booking_total
        from public.inspection_bookings ib
        join public.bookings b on b.id = ib.booking_id
       where ib.id = v_insp_id
         and b.buyer_user_id = v_uid;
      if not found then
        raise exception 'inspection_not_found_or_forbidden' using errcode = '42501';
      end if;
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
    raise exception 'staged_fee_not_user_initiated' using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'invalid_amount: computed amount is zero or null for purpose %', p_purpose
      using errcode = '22023';
  end if;

  if v_rates.vat_enabled and p_purpose in ('buyer_starter','vendor_pro','credit_topup') then
    if v_rates.prices_include_vat then
      v_net_minor   := floor(v_amount::numeric / (1 + v_rates.vat_pct / 100) + 0.5)::integer;
      v_vat_minor   := v_amount - v_net_minor;
      v_gross_minor := v_amount;
    else
      v_vat_minor   := floor(v_amount::numeric * v_rates.vat_pct / 100 + 0.5)::integer;
      v_net_minor   := v_amount;
      v_gross_minor := v_amount + v_vat_minor;
    end if;
  else
    v_net_minor   := v_amount;
    v_vat_minor   := 0;
    v_gross_minor := v_amount;
  end if;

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
    'mode',             v_mode,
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

  if p_purpose in ('buyer_starter','vendor_pro','credit_topup') then
    update public.payments set
      status        = 'cancelled',
      cancelled_at  = timezone('utc', now()),
      superseded_by = null
     where buyer_user_id = v_uid
       and purpose       = p_purpose
       and status        in ('pending_payment', 'pending')
       and coalesce(meta->>'mode', 'buyer') = v_mode
       and id != coalesce(v_payment_id, '00000000-0000-0000-0000-000000000000'::uuid);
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
    jsonb_build_object(
      'ref_ids', p_ref_ids,
      'purpose', p_purpose,
      'mode',    v_mode
    ),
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
    'mode',          v_mode,
    'breakdown',     v_snapshot
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_initiate_plan_payment(p_kind text, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_key       text;
  v_existing  public.payments;
  v_amount    integer;
  v_tx_ref    text;
  v_payment_id uuid;
  v_settings  public.payment_provider_settings;
  v_mode      text;
  v_plan_slug text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_kind not in ('buyer_starter', 'vendor_pro', 'credit_topup') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  v_key := nullif(trim(coalesce(p_idempotency_key, '')), '');

  -- Idempotent: return existing open payment for this key.
  if v_key is not null then
    select * into v_existing from public.payments where idempotency_key = v_key;
    if found then
      return jsonb_build_object(
        'payment_id', v_existing.id,
        'tx_ref',     v_existing.tx_ref,
        'status',     v_existing.status,
        'amount_minor', v_existing.amount_minor,
        'currency',   v_existing.currency,
        'checkout_url', v_existing.checkout_url,
        'idempotent', true
      );
    end if;
  end if;

  -- Reuse any open pending payment for the same user + kind.
  select * into v_existing
    from public.payments
   where buyer_user_id = v_uid
     and purpose = p_kind
     and status = 'pending'
   order by created_at desc
   limit 1;
  if found then
    return jsonb_build_object(
      'payment_id', v_existing.id,
      'tx_ref',     v_existing.tx_ref,
      'status',     v_existing.status,
      'amount_minor', v_existing.amount_minor,
      'currency',   v_existing.currency,
      'checkout_url', v_existing.checkout_url,
      'idempotent', true
    );
  end if;

  select * into v_settings from public.payment_provider_settings where id = 'default';

  -- Resolve amount from app_settings.
  if p_kind = 'buyer_starter' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'buyer_starter_price_minor';
    exception when others then v_amount := null; end;
    v_amount := coalesce(v_amount, 300000); -- ₦3,000 default
    v_mode := 'buyer';

  elsif p_kind = 'vendor_pro' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'vendor_pro_price_minor';
    exception when others then v_amount := null; end;
    v_amount := coalesce(v_amount, 500000); -- ₦5,000 default
    v_mode := 'vendor';

  elsif p_kind = 'credit_topup' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'credit_pack_minor';
    exception when others then v_amount := null; end;
    v_amount := coalesce(v_amount, 100000); -- ₦1,000 default
    v_mode := 'buyer';
  end if;

  v_tx_ref := 'aa_' || p_kind || '_' || replace(v_uid::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payments (
    buyer_user_id, provider, purpose, amount_minor, currency,
    status, description, mode, tx_ref, idempotency_key, split, meta
  ) values (
    v_uid,
    case when v_settings.sandbox then 'sandbox' else 'flutterwave' end,
    p_kind,
    v_amount,
    'NGN',
    'pending',
    case p_kind
      when 'buyer_starter' then 'Starter pass'
      when 'vendor_pro'    then 'Vendor Pro'
      when 'credit_topup'  then 'Credit top-up'
    end,
    'DIRECT_SPLIT',
    v_tx_ref,
    v_key,
    '{}',
    jsonb_build_object('kind', p_kind, 'mode', v_mode, 'sandbox', v_settings.sandbox)
  )
  returning id into v_payment_id;

  return jsonb_build_object(
    'payment_id',   v_payment_id,
    'tx_ref',       v_tx_ref,
    'status',       'pending',
    'amount_minor', v_amount,
    'currency',     'NGN',
    'mode',         v_mode,
    'sandbox',      v_settings.sandbox,
    'checkout_url', null,
    'redirect_url', rtrim(v_settings.redirect_base_url, '/') || '/app/payment/return/?payment=' || v_payment_id::text
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.service_confirm_plan_payment(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pay            public.payments;
  v_ledger         jsonb;
  v_plan_result    jsonb;
  v_credit_result  jsonb;
  v_invoice_no     text;
  v_receipt_no     text;
  v_amount_naira   text;
  v_credits        integer;
  v_mode           text;
  v_ends_at        text;
  v_deep_link      text;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  if v_pay.status <> 'paid' then
    raise exception 'payment_not_paid: status is %', v_pay.status using errcode = '23000';
  end if;

  -- Already issued: idempotent
  if v_pay.invoice_number is not null and v_pay.receipt_number is not null then
    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'payment_id', p_payment_id,
      'invoice_number', v_pay.invoice_number,
      'receipt_number', v_pay.receipt_number
    );
  end if;

  v_amount_naira := '₦' || to_char((v_pay.amount_minor / 100.0), 'FM999,999,999.00');
  v_mode := coalesce(v_pay.meta->>'mode', 'buyer');

  -- ── Ledger (VAT-aware for plan/credit; split for booking purposes) ────────
  if v_pay.purpose in ('plan', 'buyer_starter', 'vendor_pro', 'credit_topup') then
    v_ledger := public.write_plan_payment_ledger_group(p_payment_id);
  elsif v_pay.purpose = 'staged_fee' then
    v_ledger := public.write_staged_fee_ledger_group(p_payment_id);
  else
    -- inspection_balance / service_payment / booking_fee / change_order
    v_ledger := public.write_payment_ledger_group(p_payment_id);
  end if;

  -- ── Entitlements ─────────────────────────────────────────────────────────
  if v_pay.purpose = 'buyer_starter' then
    v_plan_result := public.service_assign_plan_on_purchase(
      v_pay.buyer_user_id, 'buyer', 'buyer_starter', 30, p_payment_id
    );
    v_ends_at := to_char(
      (v_plan_result->>'ends_at')::timestamptz at time zone 'Africa/Lagos',
      'Mon DD, YYYY'
    );
    v_deep_link := '/app/plan/';

  elsif v_pay.purpose = 'vendor_pro' then
    v_plan_result := public.service_assign_plan_on_purchase(
      v_pay.buyer_user_id, 'vendor', 'vendor_pro', 30, p_payment_id
    );
    v_ends_at := to_char(
      (v_plan_result->>'ends_at')::timestamptz at time zone 'Africa/Lagos',
      'Mon DD, YYYY'
    );
    v_deep_link := '/vendor/plan/';
    v_mode := 'vendor';

  elsif v_pay.purpose = 'credit_topup' then
    -- Pack credits = net (listed pack), never the VAT-gross total.
    v_credits := coalesce(v_pay.net_minor, v_pay.amount_minor);
    v_credit_result := public.credit_ledger_apply(
      v_pay.buyer_user_id,
      v_mode,
      'grant',
      v_credits,
      'Credit top-up',
      'credit_topup:' || p_payment_id::text,
      v_pay.buyer_user_id,
      jsonb_build_object('payment_id', p_payment_id, 'kind', 'credit_topup')
    );
    if coalesce(v_credit_result->>'ok', 'false') <> 'true' then
      raise exception 'credit_grant_failed: %', coalesce(v_credit_result->>'error', 'unknown')
        using errcode = 'P0001';
    end if;
    v_deep_link := case when v_mode = 'vendor' then '/vendor/plan/' else '/app/plan/' end;

  else
    v_deep_link := '/checkout/?id=' || p_payment_id::text;
  end if;

  -- ── Tax invoice + receipt (only when paid; no gaps) ───────────────────────
  if v_pay.invoice_number is null then
    v_invoice_no := public.get_next_invoice_number();
  else
    v_invoice_no := v_pay.invoice_number;
  end if;

  if v_pay.receipt_number is null then
    v_receipt_no := public.get_next_receipt_number();
  else
    v_receipt_no := v_pay.receipt_number;
  end if;

  update public.payments
     set invoice_number = v_invoice_no,
         receipt_number = v_receipt_no,
         updated_at     = timezone('utc', now())
   where id = p_payment_id;

  -- ── Notify (best-effort — never roll back a paid invoice) ─────────────────
  if v_pay.buyer_user_id is not null then
    begin
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := v_mode,
        p_event_key  := 'payment.receipt',
        p_params     := jsonb_build_object(
                          'amount', v_amount_naira,
                          'reference', coalesce(v_receipt_no, v_invoice_no)
                        ),
        p_deep_link  := coalesce(v_deep_link, '/checkout/?id=' || p_payment_id::text),
        p_dedupe_key := 'payment.receipt:' || p_payment_id::text
      );

      if v_pay.purpose in ('buyer_starter', 'vendor_pro') then
        perform public.notify(
          p_user_id    := v_pay.buyer_user_id::text,
          p_mode       := v_mode,
          p_event_key  := 'purchase.confirmed',
          p_params     := jsonb_build_object(
                            'description',
                            case v_pay.purpose
                              when 'buyer_starter' then 'Your Starter pass (active until ' || coalesce(v_ends_at, '') || ')'
                              else 'Your Vendor Pro plan (active until ' || coalesce(v_ends_at, '') || ')'
                            end
                          ),
          p_deep_link  := v_deep_link,
          p_dedupe_key := 'purchase.confirmed:' || p_payment_id::text
        );
      elsif v_pay.purpose = 'credit_topup' then
        perform public.notify(
          p_user_id    := v_pay.buyer_user_id::text,
          p_mode       := v_mode,
          p_event_key  := 'purchase.confirmed',
          p_params     := jsonb_build_object(
                            'description',
                            '₦' || to_char((v_credits / 100.0), 'FM999,999') || ' in credits added to your wallet'
                          ),
          p_deep_link  := v_deep_link,
          p_dedupe_key := 'purchase.confirmed:' || p_payment_id::text
        );
      end if;
    exception when others then
      raise notice 'service_confirm_plan_payment notify failed for %: %', p_payment_id, SQLERRM;
    end;
  end if;

  return jsonb_build_object(
    'ok',             true,
    'idempotent',     false,
    'payment_id',     p_payment_id,
    'invoice_number', v_invoice_no,
    'receipt_number', v_receipt_no,
    'ledger',         v_ledger,
    'plan',           v_plan_result,
    'credits',        v_credit_result
  );
end;
$function$;

drop trigger if exists payments_record_purchase_fee on public.payments;
drop function if exists public.payments_record_purchase_fee();
drop function if exists public.admin_save_credit_pack(uuid, text, integer, integer, text, integer, boolean, boolean, text);
drop function if exists public.admin_list_credit_packs();
drop function if exists public.my_credit_packs(text);
drop table if exists public.credit_packs;
notify pgrst, 'reload schema';
