-- Rollback of 20261211000061_flw_reference_hardening.sql
-- Restores the 6-argument service_apply_flutterwave_charge from 20261210000004.
drop function if exists public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid);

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

    update public.payment_attempts
       set status     = 'failed',
           updated_at = timezone('utc', now())
     where payment_id = v_pay.id
       and tx_ref = p_tx_ref
       and status = 'open';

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

    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;

  v_result := public.service_confirm_payment_verified(
    v_pay.id, p_provider_ref, p_provider_event_id, 'charge.completed'
  );

  -- Always complete the matching attempt (legacy + P129D), and close siblings.
  update public.payment_attempts
     set status     = 'completed',
         flw_tx_id  = case
           when p_provider_ref ~ '^\d+$' then p_provider_ref::bigint
           else flw_tx_id
         end,
         updated_at = timezone('utc', now())
   where payment_id = v_pay.id
     and tx_ref = p_tx_ref
     and status = 'open';

  update public.payment_attempts
     set status     = 'timed_out',
         updated_at = timezone('utc', now())
   where payment_id = v_pay.id
     and status = 'open'
     and tx_ref is distinct from p_tx_ref;

  return v_result;
end;
$$;

revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text)
  to service_role;

drop table if exists public.processor_fee_actuals;
alter table public.payments
  drop column if exists flw_tx_id,
  drop column if exists provider_app_fee_minor,
  drop column if exists provider_merchant_fee_minor,
  drop column if exists provider_settled_minor;
