-- P129D Fix: Payment resolution for invoice-first checkout
-- Root causes:
--   1. service_apply_flutterwave_charge looks up payments.tx_ref only;
--      P129D payments have tx_ref on payment_attempts, not payments.
--   2. service_confirm_payment_verified rejects status='processing';
--      P129D payments are in 'processing' after prepare_payment_attempt.
-- Down: supabase/rollbacks/20261210000001_p129d_fix_payment_resolution.down.sql

-- ---------------------------------------------------------------------------
-- FIX 1: service_apply_flutterwave_charge
--   After legacy lookup on payments.tx_ref fails, try payment_attempts.tx_ref.
--   When found via attempt, also mark the attempt completed/failed.
-- ---------------------------------------------------------------------------
create or replace function public.service_apply_flutterwave_charge(
  p_tx_ref            text,
  p_provider_ref      text,
  p_provider_event_id text,
  p_amount_minor      integer,
  p_currency          text default 'NGN',
  p_flw_status        text default 'successful'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay          public.payments;
  v_attempt      public.payment_attempts;
  v_via_attempt  boolean := false;
  v_amount_naira text;
  v_result       jsonb;
begin
  -- 1. Legacy path: payments.tx_ref (pre-P129D rows)
  select * into v_pay from public.payments where tx_ref = p_tx_ref for update;

  -- 2. P129D path: payment_attempts.tx_ref → payments
  if not found then
    select * into v_attempt
      from public.payment_attempts
     where tx_ref = p_tx_ref;

    if found then
      select * into v_pay
        from public.payments
       where id = v_attempt.payment_id
       for update;
      v_via_attempt := true;
    end if;
  end if;

  if not found then
    -- No payment row for this tx_ref: record and ignore.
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

  -- Handle failed / cancelled status from Flutterwave.
  if p_flw_status not in ('successful', 'completed') then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payment_id, payload, status, error
    ) values (
      'flutterwave', p_provider_event_id, 'charge.failed', v_pay.id,
      jsonb_build_object('tx_ref', p_tx_ref, 'flw_status', p_flw_status),
      'applied', null
    )
    on conflict (provider, provider_event_id) do nothing;

    update public.payments
       set status        = 'failed',
           failed_reason = 'flutterwave:' || p_flw_status,
           updated_at    = timezone('utc', now())
     where id = v_pay.id and status not in ('paid');

    -- Mark attempt failed
    if v_via_attempt then
      update public.payment_attempts
         set status     = 'failed',
             updated_at = timezone('utc', now())
       where id = v_attempt.id and status = 'open';
    end if;

    if v_pay.buyer_user_id is not null then
      v_amount_naira := '₦' || to_char((v_pay.amount_minor / 100.0), 'FM999,999,999.00');
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := coalesce(v_pay.meta->>'mode', 'buyer'),
        p_event_key  := 'payment.failed',
        p_params     := jsonb_build_object('amount', v_amount_naira),
        p_deep_link  := '/app/requests/',
        p_dedupe_key := 'payment.failed:' || v_pay.id::text
      );
    end if;

    return jsonb_build_object('ok', false, 'reason', 'flw_status_not_successful', 'flw_status', p_flw_status);
  end if;

  -- Amount mismatch: flag + admin alert.
  if p_amount_minor is distinct from v_pay.amount_minor
     or upper(coalesce(p_currency, 'NGN')) <> v_pay.currency then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payment_id, payload, status, error
    ) values (
      'flutterwave', p_provider_event_id, 'charge.completed', v_pay.id,
      jsonb_build_object('tx_ref', p_tx_ref, 'amount_minor', p_amount_minor, 'currency', p_currency),
      'failed', 'amount_mismatch'
    )
    on conflict (provider, provider_event_id) do nothing;

    -- payment_events insert above is the ops record; notify_admins not called here
    -- because its type enum does not include payment_amount_mismatch.
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;

  -- Confirm payment verified (marks paid, issues receipt, grants plan, notifies).
  v_result := public.service_confirm_payment_verified(
    v_pay.id, p_provider_ref, p_provider_event_id, 'charge.completed'
  );

  -- Mark the attempt completed.
  if v_via_attempt then
    update public.payment_attempts
       set status    = 'completed',
           flw_tx_id = case
             when p_provider_ref ~ '^\d+$' then p_provider_ref::bigint
             else null
           end,
           updated_at = timezone('utc', now())
     where id = v_attempt.id;
  end if;

  return v_result;
end;
$$;

revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text)
  to service_role;

-- Keep 5-arg compat wrapper in sync.
create or replace function public.service_apply_flutterwave_charge(
  p_tx_ref            text,
  p_provider_ref      text,
  p_provider_event_id text,
  p_amount_minor      integer,
  p_currency          text default 'NGN'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.service_apply_flutterwave_charge(
    p_tx_ref, p_provider_ref, p_provider_event_id,
    p_amount_minor, p_currency,
    'successful'
  );
end;
$$;

revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- FIX 2: service_confirm_payment_verified
--   Accept 'processing' and 'pending_payment' in addition to 'pending'/'failed'.
--   P129D payments are in 'processing' when the charge arrives.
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

  -- FIX: accept processing and pending_payment (P129D statuses) as well as
  -- the original pending/failed statuses.
  if v_pay.status not in ('pending', 'pending_payment', 'processing', 'failed') then
    raise exception 'payment_not_confirmable: status is %', v_pay.status
      using errcode = '22023';
  end if;

  -- Mark paid.
  update public.payments
     set status        = 'paid',
         provider_ref  = coalesce(p_provider_ref, provider_ref),
         paid_at       = timezone('utc', now()),
         verified_at   = timezone('utc', now()),
         failed_reason = null,
         updated_at    = timezone('utc', now())
   where id = p_payment_id;

  v_amount_naira := '₦' || to_char((v_pay.amount_minor / 100.0), 'FM999,999,999.00');

  -- ---------------------------------------------------------------------------
  -- Apply by purpose (unchanged from original).
  -- ---------------------------------------------------------------------------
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

    perform public.notify(
      p_user_id    := v_pay.buyer_user_id::text,
      p_mode       := 'buyer',
      p_event_key  := 'payment.confirmed',
      p_params     := jsonb_build_object('amount', v_amount_naira),
      p_deep_link  := '/app/requests/',
      p_dedupe_key := 'payment.confirmed:' || p_payment_id::text
    );

  elsif v_pay.purpose in ('buyer_starter', 'vendor_pro', 'credit_topup',
                           'inspection_balance', 'service_payment',
                           'booking_fee', 'change_order', 'staged_fee') then
    -- P129D purposes: delegate to purpose-specific handler.
    begin
      v_plan_result := public.service_confirm_plan_payment(p_payment_id);
    exception when undefined_function then
      -- service_confirm_plan_payment not yet installed (pre-P129C env):
      -- write ledger directly.
      perform public.write_payment_ledger_group(p_payment_id, v_pay.amount_minor, 0);
      v_plan_result := jsonb_build_object('ok', true, 'fallback', true);
    end;

  else
    -- Unknown purpose: write a simple ledger entry and notify.
    perform public.write_payment_ledger_group(p_payment_id, v_pay.amount_minor, 0);
    perform public.notify(
      p_user_id    := v_pay.buyer_user_id::text,
      p_mode       := 'buyer',
      p_event_key  := 'payment.confirmed',
      p_params     := jsonb_build_object('amount', v_amount_naira),
      p_deep_link  := '/app/requests/',
      p_dedupe_key := 'payment.confirmed:' || p_payment_id::text
    );
  end if;

  -- Re-read to get issued receipt_number and invoice_number.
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

-- ---------------------------------------------------------------------------
-- FIX 3: buyer_verify_payment_attempt(p_payment_id)
--   Called by authenticated buyer (via verify-payment edge function).
--   Looks up the latest open attempt's tx_ref and returns it so the edge
--   function can call Flutterwave verify and then service_apply_flutterwave_charge.
--   Also accepts an explicit p_tx_ref to look up a specific attempt.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_get_payment_attempt_tx_ref(
  p_payment_id uuid,
  p_tx_ref     text default null
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_payment public.payments;
  v_attempt public.payment_attempts;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_payment from public.payments where id = p_payment_id;
  if not found then
    raise exception 'payment_not_found' using errcode = '42501';
  end if;

  if v_payment.buyer_user_id != v_uid then
    raise exception 'payment_forbidden' using errcode = '42501';
  end if;

  -- Look up specific tx_ref or most recent attempt
  if p_tx_ref is not null then
    select * into v_attempt
      from public.payment_attempts
     where payment_id = p_payment_id and tx_ref = p_tx_ref;
  else
    select * into v_attempt
      from public.payment_attempts
     where payment_id = p_payment_id
     order by created_at desc
     limit 1;
  end if;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_attempt');
  end if;

  return jsonb_build_object(
    'ok',          true,
    'payment_id',  p_payment_id,
    'attempt_id',  v_attempt.id,
    'tx_ref',      v_attempt.tx_ref,
    'status',      v_attempt.status,
    'amount_minor', v_payment.amount_minor,
    'currency',    v_payment.currency,
    'purpose',     v_payment.purpose,
    'flw_tx_id',   v_attempt.flw_tx_id
  );
end;
$$;

grant execute on function public.buyer_get_payment_attempt_tx_ref(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- FIX 4: prepare_payment_attempt — also write tx_ref to payments.tx_ref
--   This keeps payments.tx_ref in sync so the webhook's direct lookup works
--   for future payments. The P129D attempt_lookup fallback in Fix 1 handles
--   any old attempts whose tx_ref was not written (e.g. invoice 911cf91b).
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

  if v_payment.expires_at is not null and v_payment.expires_at < timezone('utc', now()) then
    update public.payments set status = 'expired'
     where id = p_payment_id and status not in ('paid','cancelled','expired','refunded');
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
    -- Ensure payments.tx_ref is set (may be null for old attempts)
    if v_payment.tx_ref is null then
      update public.payments set tx_ref = v_attempt.tx_ref where id = p_payment_id;
    end if;
    return jsonb_build_object(
      'attempt_id',   v_attempt.id,
      'tx_ref',       v_attempt.tx_ref,
      'checkout_url', v_attempt.checkout_url,
      'amount_minor', v_payment.amount_minor,
      'currency',     v_payment.currency,
      'purpose',      v_payment.purpose,
      'description',  v_payment.description,
      'payment_id',   p_payment_id,
      'breakdown',    v_payment.breakdown_snapshot,
      'idempotent',   true
    );
  end if;

  -- Generate a fresh tx_ref
  v_tx_ref := 'aa_' || v_payment.purpose || '_' ||
              replace(v_uid::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payment_attempts (payment_id, tx_ref)
  values (p_payment_id, v_tx_ref)
  returning id into v_attempt_id;

  -- Write tx_ref to payments row for direct webhook lookup
  update public.payments
     set status = 'processing',
         tx_ref = v_tx_ref
   where id = p_payment_id
     and status in ('pending_payment', 'pending', 'failed');

  return jsonb_build_object(
    'attempt_id',   v_attempt_id,
    'tx_ref',       v_tx_ref,
    'checkout_url', null,
    'amount_minor', v_payment.amount_minor,
    'currency',     v_payment.currency,
    'purpose',      v_payment.purpose,
    'description',  v_payment.description,
    'payment_id',   p_payment_id,
    'breakdown',    v_payment.breakdown_snapshot,
    'idempotent',   false
  );
end;
$$;

grant execute on function public.prepare_payment_attempt(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- REPAIR: backfill payments.tx_ref for existing 'processing' invoices
--   that have an attempt but no tx_ref on the payments row.
-- ---------------------------------------------------------------------------
update public.payments p
   set tx_ref = pa.tx_ref
  from (
    select distinct on (payment_id) payment_id, tx_ref
      from public.payment_attempts
     order by payment_id, created_at desc
  ) pa
 where pa.payment_id = p.id
   and p.tx_ref is null
   and p.status = 'processing';
