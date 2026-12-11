-- Down for 20261211000002: remove Prompt 132 and restore earlier functions.
select cron.unschedule('askalert-release-payouts') where exists (select 1 from cron.job where jobname = 'askalert-release-payouts');
drop trigger if exists bookings_payout_gates on public.bookings;
drop function if exists public.bookings_payout_gates();
drop function if exists public.admin_retry_payout(uuid);
drop function if exists public.service_mark_payout_failed(uuid, text);
drop function if exists public.service_mark_payout_paid(uuid, text);
drop function if exists public.release_due_payouts();
drop function if exists public.admin_release_payout(uuid, text);
drop function if exists public.service_fail_refund(uuid, text);
drop function if exists public.service_complete_refund(uuid, text);
drop function if exists public.write_booking_refund_ledger_group(uuid);
drop function if exists public.refund_booking_payment(uuid, text, text, integer);
drop function if exists public.booking_refund_amount(public.payments, text, integer);
drop function if exists public.booking_apply_payment(uuid);
drop function if exists public.get_booking_payment_summary(uuid, text);
drop function if exists public.create_booking_payment(uuid, text, text);
drop function if exists public.booking_payment_quote(public.bookings, text);
delete from public.notification_templates where event_key in
  ('booking_change_paid','payout.scheduled','payout.processing','payout.paid','payout.failed');
update public.payouts set status = 'failed' where status = 'cancelled';
alter table public.payouts drop constraint if exists payouts_status_check;
alter table public.payouts add constraint payouts_status_check
  check (status in ('pending', 'processing', 'paid', 'failed'));
alter table public.payouts
  drop column if exists eligible_at, drop column if exists frozen, drop column if exists released_by,
  drop column if exists released_at, drop column if exists release_note;
alter table public.refunds drop column if exists reason_code, drop column if exists vendor_recovery_minor;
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
create or replace function public.booking_payment_applied_advance(
  p_booking_id      uuid,
  p_state_version   integer,
  p_purpose         text,     -- 'service_payment' | 'inspection_balance'
  p_amount_minor    integer,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings;
  v_allowed_stage text;
  v_event_key     text;
begin
  case p_purpose
    when 'service_payment'    then
      v_allowed_stage := 'pay';
      v_event_key     := 'service_payment_applied';
    when 'inspection_balance' then
      v_allowed_stage := 'pay_balance';
      v_event_key     := 'balance_payment_applied';
    else
      raise exception 'unsupported_purpose' using errcode = '22023';
  end case;

  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.current_stage <> v_allowed_stage then
    raise exception 'wrong_stage'
      using errcode = '22023',
            detail  = format('expected %s, got %s', v_allowed_stage, v_booking.current_stage);
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'service', 'system', p_state_version,
    v_event_key,
    p_amount_minor,
    jsonb_build_object('purpose', p_purpose, 'amount_minor', p_amount_minor),
    coalesce(p_idempotency_key, v_event_key || ':' || p_booking_id::text)
  );
end;
$$;

revoke all on function public.booking_payment_applied_advance(uuid, integer, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.booking_payment_applied_advance(uuid, integer, text, integer, text)
  to service_role;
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
  v_pay            public.payments;
  v_booking        public.bookings;
  v_ib             public.inspection_bookings;
  v_event_id       uuid;
  v_request_id     uuid;
  v_vendor_user_id uuid;
  v_plan_result    jsonb;
  v_payout_id      uuid;
  v_amount_naira   text;
  v_invoice_no     text;
  v_receipt_no     text;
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
      'ok',                    true,
      'idempotent',            true,
      'payment_id',            p_payment_id,
      'status',                'paid',
      'booking_id',            v_pay.booking_id,
      'inspection_booking_id', v_pay.inspection_booking_id,
      'invoice_number',        v_pay.invoice_number,
      'receipt_number',        v_pay.receipt_number,
      'payout_id',             (select id from public.payouts where payment_id = p_payment_id limit 1)
    );
  end if;

  if v_pay.status not in ('pending', 'pending_payment', 'processing', 'failed') then
    raise exception 'payment_not_confirmable: status is %', v_pay.status
      using errcode = '22023';
  end if;

  -- Mark paid first (the bookkeeping handlers require status = paid).
  update public.payments
     set status        = 'paid',
         provider_ref  = coalesce(p_provider_ref, provider_ref),
         paid_at       = timezone('utc', now()),
         verified_at   = timezone('utc', now()),
         failed_reason = null,
         updated_at    = timezone('utc', now())
   where id = p_payment_id;

  v_amount_naira := '₦' || to_char((v_pay.amount_minor / 100.0), 'FM999,999,999.00');

  -- State effects of a booking or inspection payment.
  if v_pay.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone') then
    if v_pay.booking_id is not null then
      update public.bookings
         set status = 'paid', updated_at = timezone('utc', now())
       where id = v_pay.booking_id and status = 'awaiting_payment'
      returning * into v_booking;

      update public.vendor_slot_holds
         set status = 'consumed', updated_at = timezone('utc', now())
       where booking_id = v_pay.booking_id and status = 'held';

      select m.request_id into v_request_id
        from public.bookings b
        join public.missions m on m.id = b.mission_id
       where b.id = v_pay.booking_id;

      if v_request_id is not null then
        perform public.request_advance_lifecycle(v_request_id, 'IN_PROGRESS');
        perform public.request_record_event(
          v_request_id, 'job_started', 'system', null,
          jsonb_build_object('bookingId', v_pay.booking_id, 'paymentId', p_payment_id, 'paid', true)
        );
      end if;
    end if;

    if v_pay.inspection_booking_id is not null then
      select * into v_ib from public.inspection_bookings
       where id = v_pay.inspection_booking_id for update;
      if found then
        if v_pay.purpose = 'job_balance' then
          update public.inspection_bookings
             set state = 'JOB_PAID',
                 split = coalesce(split, '{}'::jsonb) || coalesce(v_pay.split, '{}'::jsonb),
                 updated_at = timezone('utc', now())
           where id = v_pay.inspection_booking_id
          returning * into v_ib;

          if v_ib.request_id is not null then
            perform public.request_advance_lifecycle(v_ib.request_id, 'IN_PROGRESS');
          end if;
        else
          update public.inspection_bookings
             set state = case
                   when state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED') then 'FEE_PAID'
                   else state
                 end,
                 fee_paid_at = coalesce(fee_paid_at, timezone('utc', now())),
                 check_in_code = coalesce(check_in_code, public.generate_check_in_code(id::text)),
                 split = coalesce(split, '{}'::jsonb) || coalesce(v_pay.split, '{}'::jsonb),
                 updated_at = timezone('utc', now())
           where id = v_pay.inspection_booking_id
          returning * into v_ib;

          if v_ib.request_id is not null then
            perform public.request_record_event(
              v_ib.request_id, 'check_in_code', 'system', null,
              jsonb_build_object('inspectionBookingId', v_ib.id, 'checkInCode', v_ib.check_in_code)
            );
          end if;
        end if;

        select vp.user_id into v_vendor_user_id
          from public.vendor_profiles vp where vp.id = v_ib.vendor_profile_id;
        if v_vendor_user_id is not null then
          perform public.notify_vendor_booking_event(
            v_vendor_user_id,
            'payment_confirmed',
            'Inspection payment confirmed',
            'A visit or job payment cleared. Open bookings to continue.',
            '/vendor/bookings/',
            jsonb_build_object(
              'inspection_booking_id', v_pay.inspection_booking_id,
              'payment_id', p_payment_id,
              'purpose', v_pay.purpose
            )
          );
        end if;
      end if;
    end if;

    if v_pay.booking_id is not null and v_pay.vendor_profile_id is not null then
      select vp.user_id into v_vendor_user_id
        from public.vendor_profiles vp where vp.id = v_pay.vendor_profile_id;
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
  end if;

  -- Money bookkeeping: ledger group, payout, invoice and receipt numbers.
  if v_pay.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'plan',
                       'buyer_starter', 'vendor_pro', 'credit_topup',
                       'inspection_balance', 'service_payment',
                       'booking_fee', 'change_order', 'staged_fee') then
    begin
      v_plan_result := public.service_confirm_plan_payment(p_payment_id);
    exception when undefined_function then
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

  select invoice_number, receipt_number into v_invoice_no, v_receipt_no
    from public.payments where id = p_payment_id;
  select id into v_payout_id from public.payouts where payment_id = p_payment_id limit 1;

  return jsonb_build_object(
    'ok',                    true,
    'idempotent',            false,
    'payment_id',            p_payment_id,
    'status',                'paid',
    'booking_id',            v_pay.booking_id,
    'inspection_booking_id', v_pay.inspection_booking_id,
    'invoice_number',        v_invoice_no,
    'receipt_number',        v_receipt_no,
    'payout_id',             v_payout_id,
    'split',                 v_pay.split,
    'purpose',               v_pay.purpose
  );
end;
$$;

revoke all on function public.service_confirm_payment_verified(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.service_confirm_payment_verified(uuid, text, text, text)
  to service_role;
