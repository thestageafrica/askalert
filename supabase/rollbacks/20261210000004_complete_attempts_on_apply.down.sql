-- Rollback: 20261210000004_complete_attempts_on_apply
-- Restores service_apply_flutterwave_charge from 20261210000001
-- (attempt completion only when found via payment_attempts.tx_ref).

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
  select * into v_pay from public.payments where tx_ref = p_tx_ref for update;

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
