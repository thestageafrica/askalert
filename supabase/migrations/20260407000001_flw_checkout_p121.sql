-- Prompt 121: Flutterwave checkout end to end — real test-card payments.
-- Block A (MONEY RULES) and Block B (NOTIFY RULES) govern this migration.
-- Down: supabase/rollbacks/20260407000001_flw_checkout_p121.down.sql

-- ---------------------------------------------------------------------------
-- 1. Extend payments.purpose to include plan and credit purchase types.
-- ---------------------------------------------------------------------------
alter table public.payments
  drop constraint if exists payments_purpose_check;

alter table public.payments
  add constraint payments_purpose_check
  check (purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone', 'plan',
    'buyer_starter', 'vendor_pro', 'credit_topup'
  ));

-- ---------------------------------------------------------------------------
-- 2. Notification templates — events 8, 9, 10, 14, 20
-- ---------------------------------------------------------------------------
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  -- 8. Payment received (receipt)
  ('payment.receipt', null,
   'Payment confirmed',
   'Your payment of {{amount}} was received. Reference: {{reference}}.',
   '/app/invoices/',
   '["in_app","push"]'::jsonb,
   'askalert_payment_received'),

  -- 9. Payment failed or abandoned
  ('payment.failed', null,
   'Payment not completed',
   'Your payment of {{amount}} did not go through. Tap to try again.',
   '/app/requests/',
   '["in_app","push"]'::jsonb,
   null),

  -- 10. Plan or credit purchase confirmed
  ('purchase.confirmed', null,
   'Purchase confirmed',
   '{{description}} is ready on your account.',
   'mode:plan',
   '["in_app","push"]'::jsonb,
   null),

  -- 14. New paid booking (vendor)
  ('booking.paid', 'vendor',
   'New booking paid',
   'A buyer has paid for a job. You can start when ready.',
   '/vendor/bookings/',
   '["in_app","push"]'::jsonb,
   'askalert_booking_paid'),

  -- 20. Admin operational alert
  ('admin.ops_alert', null,
   'Alert: {{alert_type}}',
   '{{alert_message}}',
   '/admin/alerts/',
   '["admin_bell"]'::jsonb,
   null)

on conflict (event_key) do update
  set title_tmpl  = excluded.title_tmpl,
      body_tmpl   = excluded.body_tmpl,
      deep_link   = excluded.deep_link,
      channels    = excluded.channels,
      wa_template = excluded.wa_template;

-- ---------------------------------------------------------------------------
-- 3. buyer_initiate_plan_payment — creates a pending payment row for
--    buyer_starter, vendor_pro, or credit_topup. checkout_url is set
--    after the initiate-payment Edge Function calls Flutterwave.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_initiate_plan_payment(
  p_kind            text,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.buyer_initiate_plan_payment(text, text) from public, anon;
grant execute on function public.buyer_initiate_plan_payment(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. service_set_payment_checkout_url — called by initiate-payment Edge
--    Function after creating the Flutterwave hosted link.
-- ---------------------------------------------------------------------------
create or replace function public.service_set_payment_checkout_url(
  p_payment_id  uuid,
  p_checkout_url text,
  p_provider    text default 'flutterwave'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.payments
     set checkout_url = p_checkout_url,
         provider     = coalesce(nullif(p_provider, ''), provider),
         updated_at   = timezone('utc', now())
   where id = p_payment_id
     and status = 'pending';

  if not found then
    raise exception 'payment_not_found_or_not_pending' using errcode = 'P0002';
  end if;

  return jsonb_build_object('ok', true, 'payment_id', p_payment_id);
end;
$$;

revoke all on function public.service_set_payment_checkout_url(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.service_set_payment_checkout_url(uuid, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. buyer_poll_payment_status — the return page polls this after FLW
--    redirects. It never trusts the query-string status from FLW.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_poll_payment_status(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pay public.payments;
  v_inv public.invoices;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_pay
    from public.payments
   where id = p_payment_id;

  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  -- Owner check: buyer or vendor participant.
  if v_pay.buyer_user_id is distinct from v_uid then
    if not exists (
      select 1 from public.vendor_profiles vp
      where vp.id = v_pay.vendor_profile_id and vp.user_id = v_uid
    ) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
  end if;

  select * into v_inv
    from public.invoices
   where payment_id = p_payment_id
   limit 1;

  return jsonb_build_object(
    'payment_id',    p_payment_id,
    'status',        v_pay.status,
    'purpose',       v_pay.purpose,
    'amount_minor',  v_pay.amount_minor,
    'currency',      v_pay.currency,
    'booking_id',    v_pay.booking_id,
    'invoice_id',    v_inv.id,
    'invoice_number', v_inv.invoice_number,
    'paid_at',       v_pay.paid_at,
    'failed_reason', v_pay.failed_reason
  );
end;
$$;

revoke all on function public.buyer_poll_payment_status(uuid) from public, anon;
grant execute on function public.buyer_poll_payment_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. service_assign_plan_on_purchase — assigns a paid plan without
--    requiring admin role. Called from service_confirm_payment_verified.
-- ---------------------------------------------------------------------------
create or replace function public.service_assign_plan_on_purchase(
  p_user_id    uuid,
  p_mode       text,
  p_plan_slug  text,
  p_days       integer,
  p_payment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan_id   text;
  v_version   integer;
  v_plan_name text;
  v_period    integer;
  v_starts    timestamptz := timezone('utc', now());
  v_ends      timestamptz;
  v_sub_id    uuid;
begin
  select p.id, pv.version, p.name, coalesce(pv.period_days, p_days)
    into v_plan_id, v_version, v_plan_name, v_period
    from public.plans p
    join public.plan_versions pv on pv.plan_id = p.id
   where p.slug = p_plan_slug
     and p.disabled = false
   order by pv.version desc
   limit 1;

  if v_plan_id is null then
    raise exception 'plan_not_found:%', p_plan_slug using errcode = 'P0002';
  end if;

  v_ends := v_starts + make_interval(days => coalesce(v_period, 30));

  -- Cancel any active subscription for this mode.
  update public.subscriptions
     set status = 'cancelled', ends_at = v_starts, updated_at = timezone('utc', now())
   where user_id = p_user_id and mode = p_mode and status = 'active';

  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (p_user_id, v_plan_id, v_version, p_mode, v_starts, v_ends, 'active')
  returning id into v_sub_id;

  return jsonb_build_object(
    'ok', true,
    'subscription_id', v_sub_id,
    'plan_id',   v_plan_id,
    'plan_name', v_plan_name,
    'ends_at',   v_ends
  );
end;
$$;

revoke all on function public.service_assign_plan_on_purchase(uuid, text, text, integer, uuid)
  from public, anon, authenticated;
grant execute on function public.service_assign_plan_on_purchase(uuid, text, text, integer, uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- 7. service_confirm_payment_verified — extend to call notify() and handle
--    plan/credit purchase types. Replaces the old version.
-- ---------------------------------------------------------------------------
create or replace function public.service_confirm_payment_verified(
  p_payment_id      uuid,
  p_provider_ref    text default null,
  p_provider_event_id text default null,
  p_event_type      text default 'charge.completed'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay        public.payments;
  v_split      jsonb;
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

  -- Mark paid.
  update public.payments
     set status        = 'paid',
         provider_ref  = coalesce(p_provider_ref, provider_ref),
         paid_at       = timezone('utc', now()),
         verified_at   = timezone('utc', now()),
         failed_reason = null,
         updated_at    = timezone('utc', now())
   where id = p_payment_id;

  -- Format amount for notifications (₦ in Naira with separator).
  v_amount_naira := '₦' || to_char((v_pay.amount_minor / 100.0), 'FM999,999,999.00');

  -- ---------------------------------------------------------------------------
  -- Apply by purpose.
  -- ---------------------------------------------------------------------------

  if v_pay.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'plan') then
    -- Booking / inspection path: existing ledger + payout logic.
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
               when state in ('INSPECTION_REQUESTED','ACCEPTED','SCHEDULED') then 'FEE_PAID'
               else state
             end,
             updated_at = timezone('utc', now())
       where id = v_pay.inspection_booking_id;
    end if;

    -- Invoice.
    v_invoice_no := 'INV-' || lpad(nextval('public.invoice_number_seq')::text, 6, '0');
    insert into public.invoices (
      invoice_number, payment_id, booking_id, buyer_user_id, vendor_profile_id,
      kind, lines, total_minor, currency
    ) values (
      v_invoice_no, p_payment_id, v_pay.booking_id, v_pay.buyer_user_id, v_pay.vendor_profile_id,
      'payment',
      jsonb_build_array(
        jsonb_build_object('label', 'Job total',           'amountMinor', v_pay.amount_minor),
        jsonb_build_object('label', 'AskAlert commission', 'amountMinor', v_commission),
        jsonb_build_object('label', 'Vendor share',        'amountMinor', v_vendor_share)
      ),
      v_pay.amount_minor, v_pay.currency
    )
    returning id into v_invoice_id;

    -- Notify buyer: event 8 (receipt).
    if v_pay.buyer_user_id is not null then
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'buyer',
        p_event_key  := 'payment.receipt',
        p_params     := jsonb_build_object(
                          'amount',    v_amount_naira,
                          'reference', coalesce(v_invoice_no, coalesce(v_pay.tx_ref, ''))
                        ),
        p_deep_link  := '/app/invoices/',
        p_dedupe_key := 'payment.receipt:' || p_payment_id::text
      );
    end if;

    -- Notify vendor: event 14 (booking paid).
    if v_pay.booking_id is not null and v_pay.vendor_profile_id is not null then
      select vp.user_id into v_vendor_user_id
        from public.vendor_profiles vp
       where vp.id = v_pay.vendor_profile_id;

      if v_vendor_user_id is not null then
        perform public.notify(
          p_user_id    := v_vendor_user_id::text,
          p_mode       := 'vendor',
          p_event_key  := 'booking.paid',
          p_params     := jsonb_build_object('amount', v_amount_naira),
          p_deep_link  := '/vendor/bookings/',
          p_dedupe_key := 'booking.paid:' || v_pay.booking_id::text
        );
      end if;
    end if;

  elsif v_pay.purpose = 'buyer_starter' then
    -- Assign buyer Starter plan.
    v_plan_result := public.service_assign_plan_on_purchase(
      v_pay.buyer_user_id, 'buyer', 'buyer_starter', 30, p_payment_id
    );
    v_ends_at := to_char(
      (v_plan_result->>'ends_at')::timestamptz at time zone 'Africa/Lagos',
      'Mon DD, YYYY'
    );

    insert into public.ledger_entries (
      payment_id, account, direction, amount_minor, currency, memo
    ) values (
      p_payment_id, 'platform_revenue', 'credit', v_pay.amount_minor, v_pay.currency, 'Starter pass'
    );

    -- Invoice.
    v_invoice_no := 'INV-' || lpad(nextval('public.invoice_number_seq')::text, 6, '0');
    insert into public.invoices (
      invoice_number, payment_id, buyer_user_id, kind, lines, total_minor, currency
    ) values (
      v_invoice_no, p_payment_id, v_pay.buyer_user_id, 'payment',
      jsonb_build_array(jsonb_build_object('label', 'Starter pass', 'amountMinor', v_pay.amount_minor)),
      v_pay.amount_minor, v_pay.currency
    )
    returning id into v_invoice_id;

    -- Notify buyer: event 8 (receipt) + event 10 (purchase confirmed).
    if v_pay.buyer_user_id is not null then
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'buyer',
        p_event_key  := 'payment.receipt',
        p_params     := jsonb_build_object('amount', v_amount_naira, 'reference', v_invoice_no),
        p_deep_link  := '/app/plan/',
        p_dedupe_key := 'payment.receipt:' || p_payment_id::text
      );
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'buyer',
        p_event_key  := 'purchase.confirmed',
        p_params     := jsonb_build_object(
                          'description', 'Your Starter pass (active until ' || v_ends_at || ')'
                        ),
        p_deep_link  := '/app/plan/',
        p_dedupe_key := 'purchase.confirmed:' || p_payment_id::text
      );
    end if;

  elsif v_pay.purpose = 'vendor_pro' then
    -- Assign vendor Pro plan.
    v_plan_result := public.service_assign_plan_on_purchase(
      v_pay.buyer_user_id, 'vendor', 'vendor_pro', 30, p_payment_id
    );
    v_ends_at := to_char(
      (v_plan_result->>'ends_at')::timestamptz at time zone 'Africa/Lagos',
      'Mon DD, YYYY'
    );

    insert into public.ledger_entries (
      payment_id, account, direction, amount_minor, currency, memo
    ) values (
      p_payment_id, 'platform_revenue', 'credit', v_pay.amount_minor, v_pay.currency, 'Vendor Pro'
    );

    v_invoice_no := 'INV-' || lpad(nextval('public.invoice_number_seq')::text, 6, '0');
    insert into public.invoices (
      invoice_number, payment_id, buyer_user_id, kind, lines, total_minor, currency
    ) values (
      v_invoice_no, p_payment_id, v_pay.buyer_user_id, 'payment',
      jsonb_build_array(jsonb_build_object('label', 'Vendor Pro', 'amountMinor', v_pay.amount_minor)),
      v_pay.amount_minor, v_pay.currency
    )
    returning id into v_invoice_id;

    if v_pay.buyer_user_id is not null then
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'vendor',
        p_event_key  := 'payment.receipt',
        p_params     := jsonb_build_object('amount', v_amount_naira, 'reference', v_invoice_no),
        p_deep_link  := '/vendor/plan/',
        p_dedupe_key := 'payment.receipt:' || p_payment_id::text
      );
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'vendor',
        p_event_key  := 'purchase.confirmed',
        p_params     := jsonb_build_object(
                          'description', 'Your Vendor Pro plan (active until ' || v_ends_at || ')'
                        ),
        p_deep_link  := '/vendor/plan/',
        p_dedupe_key := 'purchase.confirmed:' || p_payment_id::text
      );
    end if;

  elsif v_pay.purpose = 'credit_topup' then
    -- Add credits to wallet.
    v_ledger_res := public.credit_ledger_apply(
      v_pay.buyer_user_id,
      coalesce(v_pay.meta->>'mode', 'buyer'),
      'grant',
      v_pay.amount_minor,
      'Credit top-up',
      'credit_topup:' || p_payment_id::text,
      v_pay.buyer_user_id,
      jsonb_build_object('payment_id', p_payment_id, 'kind', 'credit_topup')
    );

    insert into public.ledger_entries (
      payment_id, account, direction, amount_minor, currency, memo
    ) values (
      p_payment_id, 'platform_revenue', 'credit', v_pay.amount_minor, v_pay.currency, 'Credit top-up'
    );

    v_invoice_no := 'INV-' || lpad(nextval('public.invoice_number_seq')::text, 6, '0');
    insert into public.invoices (
      invoice_number, payment_id, buyer_user_id, kind, lines, total_minor, currency
    ) values (
      v_invoice_no, p_payment_id, v_pay.buyer_user_id, 'payment',
      jsonb_build_array(jsonb_build_object('label', 'Credits', 'amountMinor', v_pay.amount_minor)),
      v_pay.amount_minor, v_pay.currency
    )
    returning id into v_invoice_id;

    -- Notify: event 8 + 10.
    if v_pay.buyer_user_id is not null then
      v_credits_added := v_pay.amount_minor; -- 1 kobo = 1 credit
      v_mode := coalesce(v_pay.meta->>'mode', 'buyer');
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := v_mode,
        p_event_key  := 'payment.receipt',
        p_params     := jsonb_build_object('amount', v_amount_naira, 'reference', v_invoice_no),
        p_deep_link  := '/app/plan/',
        p_dedupe_key := 'payment.receipt:' || p_payment_id::text
      );
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := v_mode,
        p_event_key  := 'purchase.confirmed',
        p_params     := jsonb_build_object(
                          'description', '₦' || to_char((v_credits_added / 100.0), 'FM999,999') || ' in credits added to your wallet'
                        ),
        p_deep_link  := '/app/plan/',
        p_dedupe_key := 'purchase.confirmed:' || p_payment_id::text
      );
    end if;
  end if;

  return jsonb_build_object(
    'ok',            true,
    'payment_id',    p_payment_id,
    'status',        'paid',
    'booking_id',    v_pay.booking_id,
    'invoice_id',    v_invoice_id,
    'invoice_number', v_invoice_no,
    'payout_id',     v_payout_id,
    'split',         v_pay.split,
    'purpose',       v_pay.purpose
  );
end;
$$;

revoke all on function public.service_confirm_payment_verified(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.service_confirm_payment_verified(uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 8. service_apply_flutterwave_charge — extend to handle failures and
--    notify on amount mismatch (admin event 20).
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
  v_pay   public.payments;
  v_amount_naira text;
begin
  select * into v_pay from public.payments where tx_ref = p_tx_ref for update;

  if not found then
    -- No payment row for this tx_ref: dead-letter the event.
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

    -- Notify buyer: event 9 (payment failed).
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

  -- Amount mismatch: flag + admin alert (event 20).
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

    -- Admin alert via notify_admins (which writes to admin_notifications).
    perform public.notify_admins(
      p_type       := 'payment_amount_mismatch',
      p_title      := 'Payment amount mismatch',
      p_body       := 'Payment ' || v_pay.id::text || ': expected ' || v_pay.amount_minor::text ||
                      ' kobo but received ' || p_amount_minor::text || ' kobo from Flutterwave.',
      p_severity   := 'critical',
      p_entity_type := 'payment',
      p_entity_id  := v_pay.id,
      p_deep_link  := '/admin/payments/',
      p_dedupe_key := 'amount_mismatch:' || p_provider_event_id,
      p_audience   := 'all'
    );

    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;

  return public.service_confirm_payment_verified(
    v_pay.id, p_provider_ref, p_provider_event_id, 'charge.completed'
  );
end;
$$;

revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text)
  to service_role;

-- Keep old 5-arg signature working (called by existing process-jobs).
-- Must retain the default on p_currency to match the existing function in production.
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
-- 9. service_reconcile_stuck_payments — called by pg_cron every 15 min.
--    Returns payment IDs that need re-verification via Flutterwave API.
-- ---------------------------------------------------------------------------
create or replace function public.service_reconcile_stuck_payments()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := timezone('utc', now()) - interval '10 minutes';
  v_rows   jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'payment_id', p.id,
    'tx_ref',     p.tx_ref,
    'purpose',    p.purpose,
    'amount_minor', p.amount_minor,
    'created_at', p.created_at
  )), '[]'::jsonb)
  into v_rows
  from public.payments p
  where p.status in ('pending')
    and p.tx_ref is not null
    and p.provider = 'flutterwave'
    and p.created_at < v_cutoff;

  return jsonb_build_object(
    'ok',    true,
    'count', jsonb_array_length(v_rows),
    'rows',  v_rows,
    'cutoff', v_cutoff
  );
end;
$$;

revoke all on function public.service_reconcile_stuck_payments() from public, anon, authenticated;
grant execute on function public.service_reconcile_stuck_payments() to service_role;

-- ---------------------------------------------------------------------------
-- 10. pg_cron: reconciliation every 15 minutes via process-jobs kick.
--     (process-jobs must call service_reconcile_stuck_payments and
--      re-verify each row via Flutterwave API.)
-- ---------------------------------------------------------------------------
-- Unschedule first so the CREATE OR REPLACE is idempotent.
select cron.unschedule('reconcile-stuck-payments')
  where exists (select 1 from cron.job where jobname = 'reconcile-stuck-payments');

select cron.schedule(
  'reconcile-stuck-payments',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := current_setting('app.supabase_url') || '/functions/v1/process-jobs?reconcile=1',
    headers := jsonb_build_object(
                 'content-type', 'application/json',
                 'x-askalert-cron-secret', current_setting('app.cron_secret')
               ),
    body    := '{"reconcile":true}'::jsonb
  );
  $$
);
