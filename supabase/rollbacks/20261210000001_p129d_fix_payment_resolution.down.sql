-- Rollback: restore service_apply_flutterwave_charge to payments.tx_ref-only lookup
-- and service_confirm_payment_verified to only accept 'pending'/'failed'.
-- WARNING: invoices confirmed while this fix was live will stay paid.

drop function if exists public.buyer_get_payment_attempt_tx_ref(uuid, text);

-- Restore service_apply_flutterwave_charge to original (payments.tx_ref only)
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
    update public.payments set status = 'failed', failed_reason = 'flutterwave:' || p_flw_status,
      updated_at = timezone('utc', now()) where id = v_pay.id and status not in ('paid');
    return jsonb_build_object('ok', false, 'reason', 'flw_status_not_successful');
  end if;
  if p_amount_minor is distinct from v_pay.amount_minor
     or upper(coalesce(p_currency, 'NGN')) <> v_pay.currency then
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;
  return public.service_confirm_payment_verified(v_pay.id, p_provider_ref, p_provider_event_id, 'charge.completed');
end;
$$;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text) to service_role;

-- Restore service_confirm_payment_verified to only accept pending/failed
create or replace function public.service_confirm_payment_verified(
  p_payment_id        uuid,
  p_provider_ref      text    default null,
  p_provider_event_id text    default null,
  p_event_type        text    default 'charge.completed'
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_pay public.payments;
  v_event_id uuid;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then raise exception 'payment_not_found' using errcode = 'P0002'; end if;
  if p_provider_event_id is not null then
    insert into public.payment_events (provider, provider_event_id, event_type, payment_id, payload, status, applied_at)
    values (coalesce(v_pay.provider, 'flutterwave'), p_provider_event_id, p_event_type, p_payment_id,
            jsonb_build_object('provider_ref', p_provider_ref), 'applied', timezone('utc', now()))
    on conflict (provider, provider_event_id) do nothing returning id into v_event_id;
    if v_event_id is null then
      return jsonb_build_object('ok', true, 'idempotent', true, 'payment_id', p_payment_id, 'status', v_pay.status);
    end if;
  end if;
  if v_pay.status = 'paid' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'payment_id', p_payment_id, 'status', 'paid');
  end if;
  if v_pay.status not in ('pending', 'failed') then
    raise exception 'payment_not_confirmable' using errcode = '22023';
  end if;
  update public.payments set status = 'paid', provider_ref = coalesce(p_provider_ref, provider_ref),
    paid_at = timezone('utc', now()), verified_at = timezone('utc', now()), failed_reason = null,
    updated_at = timezone('utc', now()) where id = p_payment_id;
  return jsonb_build_object('ok', true, 'idempotent', false, 'payment_id', p_payment_id, 'status', 'paid');
end;
$$;
grant execute on function public.service_confirm_payment_verified(uuid, text, text, text) to service_role;
