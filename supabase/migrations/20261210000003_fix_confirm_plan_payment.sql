-- Fix: service_confirm_plan_payment was referenced but never created.
-- Fallback called write_payment_ledger_group(payment_id, amount_minor, 0) which
-- (a) passed amount as p_credited_commission and (b) for exclusive-VAT plan/
-- credit invoices re-added VAT on the gross → ledger_unbalanced
-- (debit=gross, credit=gross+vat), so reconcile-payment could never mark paid.
-- Down: supabase/rollbacks/20261210000003_fix_confirm_plan_payment.down.sql

-- ---------------------------------------------------------------------------
-- 0. Receipt sequence (paired with tax invoice; issued only on paid)
-- ---------------------------------------------------------------------------
alter table public.invoice_sequences
  add column if not exists next_receipt_seq integer not null default 1
    check (next_receipt_seq >= 1);

create or replace function public.get_next_receipt_number(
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
  insert into public.invoice_sequences (year, next_receipt_seq)
  values (v_year, 2)
  on conflict (year) do update
    set next_receipt_seq = invoice_sequences.next_receipt_seq + 1
  returning next_receipt_seq - 1 into v_seq;

  return 'RCP-' || v_year::text || '-' || lpad(v_seq::text, 6, '0');
end;
$$;

revoke all on function public.get_next_receipt_number(integer) from public, anon, authenticated;
grant execute on function public.get_next_receipt_number(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 1. service_confirm_plan_payment(payment_id)
--    Ledger + entitlement + invoice/receipt for P129D purposes.
-- ---------------------------------------------------------------------------
create or replace function public.service_confirm_plan_payment(
  p_payment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.service_confirm_plan_payment(uuid) from public, anon, authenticated;
grant execute on function public.service_confirm_plan_payment(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Fix fallback in service_confirm_payment_verified
--    Prefer the real function; if somehow missing, use write_plan_payment_ledger_group
--    for plan/credit purposes (never write_payment_ledger_group with amount as arg 2).
-- ---------------------------------------------------------------------------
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
