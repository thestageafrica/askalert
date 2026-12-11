-- Restores service_confirm_payment_verified as defined in 20261210000003_fix_confirm_plan_payment.sql
create or replace function public.service_confirm_payment_verified(
  p_payment_id        uuid,
  p_provider_ref      text    default null,
  p_provider_event_id text    default null,
  p_event_type        text    default 'charge.completed'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay          public.payments;
  v_split        jsonb;
  v_vendor_share integer;
  v_commission   integer;
  v_invoice_id   uuid;
  v_invoice_no   text;
  v_payout_id    uuid;
  v_booking      public.bookings;
  v_event_id     uuid;
  v_vendor_user_id uuid;
  v_plan_result  jsonb;
  v_amount_naira text;
  v_credits_added integer;
  v_ledger_res   jsonb;
  v_mode         text;
  v_description  text;
  v_ends_at      text;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  -- Idempotent on provider_event_id.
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
      return jsonb_build_object(
        'ok',         true,
        'idempotent', true,
        'payment_id', p_payment_id,
        'status',     v_pay.status
      );
    end if;
  end if;

  if v_pay.status = 'paid' then
    return jsonb_build_object(
      'ok',         true,
      'idempotent', true,
      'payment_id', p_payment_id,
      'status',     'paid',
      'booking_id', v_pay.booking_id
    );
  end if;

  if v_pay.status not in ('pending', 'pending_payment', 'processing', 'failed') then
    raise exception 'payment_not_confirmable: status is %', v_pay.status
      using errcode = '22023';
  end if;

  -- Mark paid first (entitlement handlers require status = paid).
  update public.payments
     set status        = 'paid',
         provider_ref  = coalesce(p_provider_ref, provider_ref),
         paid_at       = timezone('utc', now()),
         verified_at   = timezone('utc', now()),
         failed_reason = null,
         updated_at    = timezone('utc', now())
   where id = p_payment_id;

  v_amount_naira := '₦' || to_char((v_pay.amount_minor / 100.0), 'FM999,999,999.00');

  if v_pay.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'plan') then
    v_split        := v_pay.split;
    v_vendor_share := coalesce((v_split->>'vendorShareMinor')::integer, 0);
    v_commission   := coalesce((v_split->>'commissionMinor')::integer, 0);

    insert into public.ledger_entries (
      payment_id, booking_id, account, direction, amount_minor, currency, memo
    ) values
      (p_payment_id, v_pay.booking_id, 'buyer_cash',       'debit',  v_pay.amount_minor,         v_pay.currency, 'Buyer charge'),
      (p_payment_id, v_pay.booking_id, 'platform_revenue', 'credit', greatest(v_commission, 0),  v_pay.currency, 'Commission'),
      (p_payment_id, v_pay.booking_id, 'vendor_payable',   'credit', greatest(v_vendor_share, 0),v_pay.currency, 'Vendor share');

    if v_pay.booking_id is not null then
      update public.bookings
         set status = 'paid', updated_at = timezone('utc', now())
       where id = v_pay.booking_id and status = 'awaiting_payment'
      returning * into v_booking;

      if v_pay.vendor_profile_id is not null and v_vendor_share > 0 then
        insert into public.payouts (
          vendor_profile_id, payment_id, booking_id, amount_minor, currency,
          status, flutterwave_subaccount_id
        )
        select
          v_pay.vendor_profile_id, p_payment_id, v_pay.booking_id,
          v_vendor_share, v_pay.currency, 'pending',
          vp.flutterwave_subaccount_id
         from public.vendor_profiles vp
        where vp.id = v_pay.vendor_profile_id
        on conflict (payment_id) do nothing
        returning id into v_payout_id;
      end if;
    end if;

    if v_pay.buyer_user_id is not null then
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'buyer',
        p_event_key  := 'payment.confirmed',
        p_params     := jsonb_build_object('amount', v_amount_naira),
        p_deep_link  := '/app/requests/',
        p_dedupe_key := 'payment.confirmed:' || p_payment_id::text
      );
    end if;

  elsif v_pay.purpose in ('buyer_starter', 'vendor_pro', 'credit_topup',
                           'inspection_balance', 'service_payment',
                           'booking_fee', 'change_order', 'staged_fee') then
    begin
      v_plan_result := public.service_confirm_plan_payment(p_payment_id);
    exception when undefined_function then
      -- Safety net only: VAT-aware plan ledger, never the unbalanced exclusive path.
      if v_pay.purpose in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan') then
        perform public.write_plan_payment_ledger_group(p_payment_id);
      else
        perform public.write_payment_ledger_group(p_payment_id);
      end if;
      v_plan_result := jsonb_build_object('ok', true, 'fallback', true);
    end;

  else
    perform public.write_payment_ledger_group(p_payment_id);
    if v_pay.buyer_user_id is not null then
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'buyer',
        p_event_key  := 'payment.confirmed',
        p_params     := jsonb_build_object('amount', v_amount_naira),
        p_deep_link  := '/app/requests/',
        p_dedupe_key := 'payment.confirmed:' || p_payment_id::text
      );
    end if;
  end if;

  select receipt_number, invoice_number into v_pay.receipt_number, v_pay.invoice_number
    from public.payments where id = p_payment_id;

  return jsonb_build_object(
    'ok',             true,
    'idempotent',     false,
    'payment_id',     p_payment_id,
    'status',         'paid',
    'receipt_number', v_pay.receipt_number,
    'invoice_number', v_pay.invoice_number
  );
end;
$$;

revoke all on function public.service_confirm_payment_verified(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.service_confirm_payment_verified(uuid, text, text, text)
  to service_role;
