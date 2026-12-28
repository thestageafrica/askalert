CREATE OR REPLACE FUNCTION public.service_confirm_payment_verified(p_payment_id uuid, p_provider_ref text DEFAULT NULL::text, p_provider_event_id text DEFAULT NULL::text, p_event_type text DEFAULT 'charge.completed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pay            public.payments;
  v_event_id       uuid;
  v_plan_result    jsonb;
  v_payout_id      uuid;
  v_invoice_no     text;
  v_receipt_no     text;
  v_amount_naira   text;
  v_booking_purpose boolean;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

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
        'ok', true, 'idempotent', true, 'payment_id', p_payment_id, 'status', v_pay.status);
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

  update public.payments
     set status        = 'paid',
         provider_ref  = coalesce(p_provider_ref, provider_ref),
         paid_at       = timezone('utc', now()),
         verified_at   = timezone('utc', now()),
         failed_reason = null,
         updated_at    = timezone('utc', now())
   where id = p_payment_id;

  v_amount_naira := public.format_naira_minor(v_pay.amount_minor);
  v_booking_purpose := v_pay.purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone',
    'inspection_balance', 'service_payment', 'change_order');

  -- Bookkeeping first: the money is real whatever happens to the stage.
  if v_pay.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'plan',
                       'buyer_starter', 'vendor_pro', 'credit_topup',
                       'inspection_balance', 'service_payment',
                       'booking_fee', 'change_order', 'staged_fee') then
    v_plan_result := public.service_confirm_plan_payment(p_payment_id);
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

  -- State effects of a booking payment.
  if v_booking_purpose and (v_pay.booking_id is not null or v_pay.inspection_booking_id is not null) then
    begin
      perform public.booking_apply_payment(p_payment_id);
    exception when others then
      begin
        perform public.notify_admins(
          'system', 'A payment arrived but the booking did not move',
          'A booking payment was recorded, but the booking could not move to its next step. Review it by hand.',
          'payment', p_payment_id::text, '/admin/payments/',
          'payment_apply_failed:' || p_payment_id::text, 'all', null, 'admin_operations');
      exception when others then
        perform public.ops_alert('service_confirm_payment_verified', sqlstate);
      end;
    end;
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
$function$;

CREATE OR REPLACE FUNCTION public.write_booking_refund_ledger_group(p_refund_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ref      public.refunds;
  v_pay      public.payments;
  v_group    uuid := gen_random_uuid();
  v_booking  uuid;
  v_vendor   integer;
  v_vat      integer;
  v_comm     integer;
  v_proc     integer;
  v_base     integer;
  v_base_r   integer;
  v_from_proc integer;
  v_vendor_r integer;
  v_vat_r    integer;
  v_comm_r   integer;
  v_cn       text;
begin
  select * into v_ref from public.refunds where id = p_refund_id;
  select * into v_pay from public.payments where id = v_ref.payment_id;

  if exists (select 1 from public.ledger_entries where refund_id = p_refund_id) then
    return jsonb_build_object('idempotent', true);
  end if;

  v_booking := coalesce(v_pay.booking_id,
    (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));

  select
    coalesce(sum(credit_minor) filter (where account = 'vendor_payable'), 0),
    coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0),
    coalesce(sum(credit_minor) filter (where account = 'platform_commission'), 0),
    coalesce(sum(credit_minor) filter (where account = 'processor_fees'), 0)
  into v_vendor, v_vat, v_comm, v_proc
  from public.ledger_entries
  where payment_id = v_pay.id and refund_id is null and entry_group_id is not null;

  v_base := v_vendor + v_vat + v_comm;
  if v_base <= 0 then
    raise exception 'no_ledger_to_reverse' using errcode = '23000';
  end if;

  -- The refund comes first out of the vendor, VAT and commission lines in
  -- proportion; only if it is bigger than those does it reach the processor fee.
  v_base_r    := least(v_ref.amount_minor, v_base);
  v_from_proc := v_ref.amount_minor - v_base_r;
  v_vat_r     := floor(v_vat::numeric  * v_base_r / v_base + 0.5)::integer;
  v_comm_r    := floor(v_comm::numeric * v_base_r / v_base + 0.5)::integer;
  v_vendor_r  := v_base_r - v_vat_r - v_comm_r;      -- remainder to the vendor line
  if v_vendor_r < 0 then
    v_comm_r := v_comm_r + v_vendor_r;
    v_vendor_r := 0;
  end if;

  insert into public.ledger_entries (
    entry_group_id, payment_id, refund_id, booking_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group, v_pay.id, p_refund_id, v_booking, 'booking_funds',
    'credit', v_ref.amount_minor, 0, v_ref.amount_minor, 'NGN', 'refund_out', 'Refund paid out'
  );
  if v_vendor_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'vendor_payable',
      'debit', v_vendor_r, v_vendor_r, 0, 'NGN', 'refund_vendor', 'Refund: vendor share reversed');
  end if;
  if v_vat_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'vat_payable',
      'debit', v_vat_r, v_vat_r, 0, 'NGN', 'refund_vat', 'Refund: VAT reversed');
  end if;
  if v_comm_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'platform_commission',
      'debit', v_comm_r, v_comm_r, 0, 'NGN', 'refund_commission', 'Refund: commission reversed');
  end if;
  if v_from_proc > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'processor_fees',
      'debit', v_from_proc, v_from_proc, 0, 'NGN', 'refund_proc_fee', 'Refund: processing fee returned');
  end if;

  perform public.assert_ledger_group_balanced(v_group);

  v_cn := public.get_next_credit_note_number();
  update public.refunds
     set credit_note_number = v_cn,
         vat_refund_minor   = v_vat_r,
         net_refund_minor   = amount_minor - v_vat_r,
         vendor_recovery_minor = null
   where id = p_refund_id;

  return jsonb_build_object('entry_group_id', v_group, 'credit_note_number', v_cn,
    'vendor_reversed_minor', v_vendor_r, 'vat_reversed_minor', v_vat_r,
    'commission_reversed_minor', v_comm_r, 'processor_fee_returned_minor', v_from_proc,
    'idempotent', false);
end;
$function$;

create or replace function public.payments_record_purchase_fee()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reported integer := case when new.provider_app_fee_minor is null and new.provider_merchant_fee_minor is null then null
                             else coalesce(new.provider_app_fee_minor, 0) + coalesce(new.provider_merchant_fee_minor, 0) end;
begin
  if new.status = 'paid' and new.purpose in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan') then
    if exists (select 1 from public.processor_fees where payment_id = new.id and kind = 'collection') then
      if v_reported is not null then
        update public.processor_fees set amount_minor = v_reported, source = 'flutterwave_response'
         where payment_id = new.id and kind = 'collection' and source = 'estimate';
      end if;
    else
      insert into public.processor_fees (payment_id, kind, provider, amount_minor, currency, bearer, source)
      values (new.id, 'collection', 'flutterwave', coalesce(v_reported, 0), 'NGN', 'platform',
              case when v_reported is null then 'estimate' else 'flutterwave_response' end);
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists club_refund_settled on public.refunds;
drop function if exists public.club_refund_settled();
drop trigger if exists club_batch_cancelled on public.club_batches;
drop function if exists public.club_batch_cancelled();
drop function if exists public.admin_close_club_window(uuid, text, text);
drop function if exists public.admin_open_club_window(uuid);
drop function if exists public.club_cancel_order(uuid);
drop function if exists public.club_my_orders();
drop function if exists public.club_checkout(uuid, integer, text);
drop function if exists public.club_confirm_payment(uuid);
drop function if exists public.club_lock(uuid);
drop function if exists public.club_queue_refund(uuid, text, integer);
drop function if exists public.club_units(uuid, uuid, boolean);
drop table if exists public.club_ledger;
drop table if exists public.club_orders;
-- Club payments already made are records of money: the constraint keeps allowing them.
notify pgrst, 'reload schema';
