-- Restore what paying a booking or an inspection fee does.
--
-- service_confirm_payment_verified was rewritten in P121, P129d and again in
-- 20261210000003. Each copy dropped part of the P104 behaviour for booking and
-- inspection purposes. The current version only wrote raw ledger rows and set
-- bookings.status = 'paid'. It no longer:
--   * consumed the vendor slot hold
--   * moved the request to IN_PROGRESS and recorded job_started
--   * moved an inspection booking to FEE_PAID (and issued the check-in code)
--     or JOB_PAID
--   * issued an invoice or receipt number for the payment
--   * returned payout_id, invoice_number or the booking ids to the caller
--   * told the vendor
--
-- This version keeps the state effects of P104 and hands the money bookkeeping
-- (balanced ledger group, payout row, invoice and receipt numbers, receipt
-- notification) to service_confirm_plan_payment, the P129 path that already
-- does it for every other purpose. Plan, credit and staged purposes are
-- unchanged.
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
