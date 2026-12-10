-- Payment Reconcile: central state machine for invoice resolution
-- Design: reconcile_payment(payment_id) is the ONLY way an invoice leaves 'processing'.
--   Webhook, return page, Check again button, and pg_cron all call the same edge fn.
-- Down: supabase/rollbacks/20261210000002_payment_reconcile.down.sql

-- ---------------------------------------------------------------------------
-- 0. Extend payment_attempts status constraint to include 'timed_out'
-- ---------------------------------------------------------------------------
alter table public.payment_attempts
  drop constraint if exists payment_attempts_status_check;
alter table public.payment_attempts
  add constraint payment_attempts_status_check
  check (status in ('open', 'completed', 'cancelled', 'failed', 'timed_out'));

-- ---------------------------------------------------------------------------
-- 1. get_payment_invoice — add attempt_created_at to response
--    UI needs it to decide: <15 min → "Confirming" vs ≥15 min → "Pay again"
-- ---------------------------------------------------------------------------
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
    where vp.id = v_payment.vendor_profile_id
      and vp.user_id = v_uid
  ) then
    v_audience := 'vendor';
  elsif public.is_admin() then
    v_audience := 'admin';
  else
    raise exception 'invoice_forbidden' using errcode = '42501';
  end if;

  -- Latest payment attempt (any status — UI wants age of last action)
  select * into v_attempt
    from public.payment_attempts
   where payment_id = p_payment_id
   order by created_at desc
   limit 1;

  return jsonb_build_object(
    'id',                p_payment_id,
    'pay_number',        v_payment.pay_number,
    'invoice_number',    v_payment.invoice_number,
    'receipt_number',    v_payment.receipt_number,
    'purpose',           v_payment.purpose,
    'status',            v_payment.status,
    'expires_at',        v_payment.expires_at,
    'cancelled_at',      v_payment.cancelled_at,
    'paid_at',           v_payment.paid_at,
    'created_at',        v_payment.created_at,
    'audience',          v_audience,
    'breakdown',         case
      when v_audience = 'admin' then v_payment.breakdown_snapshot
      else v_payment.breakdown_snapshot - array['commission_pct','commission_minor','ceiling_minor']
    end,
    -- Attempt fields
    'attempt_status',      v_attempt.status,
    'attempt_created_at',  v_attempt.created_at,
    'checkout_url',        case when v_attempt.status = 'open' then v_attempt.checkout_url else null end
  );
end;
$$;

grant execute on function public.get_payment_invoice(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. close_stale_payment_attempt(payment_id, reason)
--    Marks all open attempts on a payment as 'timed_out' and returns the
--    payment to 'pending_payment' so the buyer can pay again.
--    Called by: reconcile-payment edge fn when FLW says failed/not-found
--    or when the attempt is older than 15 minutes.
-- ---------------------------------------------------------------------------
create or replace function public.close_stale_payment_attempt(
  p_payment_id uuid,
  p_reason     text default 'timed_out'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated_attempts integer;
  v_updated_payment  integer;
begin
  -- Close all open attempts for this payment
  with closed_attempts as (
    update public.payment_attempts
       set status     = 'timed_out',
           updated_at = timezone('utc', now())
     where payment_id = p_payment_id
       and status     = 'open'
    returning id
  )
  select count(*) into v_updated_attempts from closed_attempts;

  -- Return payment to pending_payment only if currently processing
  update public.payments
     set status        = 'pending_payment',
         failed_reason = p_reason,
         updated_at    = timezone('utc', now())
   where id     = p_payment_id
     and status = 'processing';
  get diagnostics v_updated_payment = row_count;

  return jsonb_build_object(
    'ok',               true,
    'payment_id',       p_payment_id,
    'attempts_closed',  v_updated_attempts,
    'payment_reset',    v_updated_payment > 0
  );
end;
$$;

revoke all on function public.close_stale_payment_attempt(uuid, text) from public, anon, authenticated;
grant execute on function public.close_stale_payment_attempt(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Update service_reconcile_stuck_payments to include 'processing'
--    (was only 'pending'; P129D invoices are always 'processing')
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
    'payment_id',   p.id,
    'tx_ref',       p.tx_ref,
    'purpose',      p.purpose,
    'amount_minor', p.amount_minor,
    'created_at',   p.created_at,
    'status',       p.status
  )), '[]'::jsonb)
  into v_rows
  from public.payments p
  where p.status in ('pending', 'processing', 'pending_payment')
    and p.provider = 'flutterwave'
    and p.created_at < v_cutoff
    and exists (
      select 1 from public.payment_attempts pa
       where pa.payment_id = p.id
         and pa.status = 'open'
    );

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
-- 4. Grant service_role full access to payment_attempts (belt-and-suspenders)
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on public.payment_attempts to service_role;

-- ---------------------------------------------------------------------------
-- 5. Overload check: assert no duplicate function names survive
--    (advisory — will raise if the system is in a bad state)
-- ---------------------------------------------------------------------------
do $$
declare
  v_overloaded text;
begin
  select string_agg(proname || ' (' || pronargs || ' args)', ', ')
    into v_overloaded
    from (
      select proname, pronargs,
             count(*) over (partition by proname, pronargs) as cnt
        from pg_proc
        join pg_namespace on pg_namespace.oid = pg_proc.pronamespace
       where nspname = 'public'
         and proname in (
           'service_apply_flutterwave_charge',
           'service_confirm_payment_verified',
           'get_payment_invoice',
           'buyer_get_payment_attempt_tx_ref',
           'prepare_payment_attempt',
           'close_stale_payment_attempt'
         )
    ) sub
   where cnt > 1;

  if v_overloaded is not null then
    raise exception 'overloaded_functions_detected: %', v_overloaded;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. pg_cron: reconcile processing payments every 2 minutes
--    Calls reconcile-payment edge fn for each payment in 'processing'
--    with an open attempt older than 10 minutes.
-- ---------------------------------------------------------------------------
select cron.unschedule('reconcile-processing-payments')
  where exists (select 1 from cron.job where jobname = 'reconcile-processing-payments');

select cron.schedule(
  'reconcile-processing-payments',
  '*/2 * * * *',
  $$
  select net.http_post(
    url     := current_setting('app.supabase_url') || '/functions/v1/process-jobs?reconcile_processing=1',
    headers := jsonb_build_object(
                 'content-type', 'application/json',
                 'x-askalert-cron-secret', current_setting('app.cron_secret', true)
               ),
    body    := '{"reconcile_processing":true}'::jsonb
  )
  from (select 1) t
  where current_setting('app.supabase_url', true) is not null;
  $$
);
