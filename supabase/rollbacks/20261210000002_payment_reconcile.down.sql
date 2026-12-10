-- Rollback: remove payment reconcile additions
-- WARNING: does not undo any state changes already applied to payments.

-- Restore payment_attempts status constraint (remove 'timed_out')
alter table public.payment_attempts
  drop constraint if exists payment_attempts_status_check;
alter table public.payment_attempts
  add constraint payment_attempts_status_check
  check (status in ('open', 'completed', 'cancelled', 'failed'));

select cron.unschedule('reconcile-processing-payments')
  where exists (select 1 from cron.job where jobname = 'reconcile-processing-payments');

drop function if exists public.close_stale_payment_attempt(uuid, text);

-- Restore get_payment_invoice without attempt_created_at
create or replace function public.get_payment_invoice(
  p_payment_id uuid
)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_payment   public.payments;
  v_attempt   public.payment_attempts;
  v_audience  text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_payment from public.payments where id = p_payment_id;
  if not found then
    raise exception 'invoice_not_found' using errcode = '42501';
  end if;
  if v_payment.buyer_user_id = v_uid then
    v_audience := 'buyer';
  elsif v_payment.vendor_profile_id is not null and exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_payment.vendor_profile_id and vp.user_id = v_uid
  ) then
    v_audience := 'vendor';
  elsif public.is_admin() then
    v_audience := 'admin';
  else
    raise exception 'invoice_forbidden' using errcode = '42501';
  end if;
  select * into v_attempt from public.payment_attempts
   where payment_id = p_payment_id order by created_at desc limit 1;
  return jsonb_build_object(
    'id', p_payment_id, 'pay_number', v_payment.pay_number,
    'invoice_number', v_payment.invoice_number, 'receipt_number', v_payment.receipt_number,
    'purpose', v_payment.purpose, 'status', v_payment.status,
    'expires_at', v_payment.expires_at, 'cancelled_at', v_payment.cancelled_at,
    'paid_at', v_payment.paid_at, 'created_at', v_payment.created_at,
    'audience', v_audience,
    'breakdown', case
      when v_audience = 'admin' then v_payment.breakdown_snapshot
      else v_payment.breakdown_snapshot - array['commission_pct','commission_minor','ceiling_minor']
    end,
    'attempt_status', v_attempt.status,
    'checkout_url', case when v_attempt.status = 'open' then v_attempt.checkout_url else null end
  );
end;
$$;
grant execute on function public.get_payment_invoice(uuid) to authenticated;

-- Restore service_reconcile_stuck_payments to 'pending' only
create or replace function public.service_reconcile_stuck_payments()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cutoff timestamptz := timezone('utc', now()) - interval '10 minutes';
  v_rows   jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'payment_id', p.id, 'tx_ref', p.tx_ref,
    'purpose', p.purpose, 'amount_minor', p.amount_minor, 'created_at', p.created_at
  )), '[]'::jsonb)
  into v_rows
  from public.payments p
  where p.status in ('pending')
    and p.tx_ref is not null
    and p.provider = 'flutterwave'
    and p.created_at < v_cutoff;
  return jsonb_build_object('ok', true, 'count', jsonb_array_length(v_rows), 'rows', v_rows, 'cutoff', v_cutoff);
end;
$$;
grant execute on function public.service_reconcile_stuck_payments() to service_role;
