-- Migration 124: the list the payment sweeper works from.
--
-- The cron jobs 'reconcile-stuck-payments' (every 15 minutes) and 'reconcile-processing-payments' (every
-- 2 minutes) post to process-jobs with ?reconcile=1 and ?reconcile_processing=1, but process-jobs never
-- acted on either, and service_reconcile_stuck_payments only listed payments that had an open attempt and
-- provider 'flutterwave'. A payment from the old Book route (no pay number, no attempt) was never listed, so
-- nothing but a webhook or the buyer's return page could confirm it.
--
-- This lists every payment that is waiting for money and old enough for the webhook to have come:
-- pending, pending_payment or processing, older than 3 minutes, younger than 24 hours, with every
-- tx_ref it has (the payment's own and each attempt's). It only reads; process-jobs asks Flutterwave
-- about each tx_ref and applies the answer through service_apply_flutterwave_charge, which re-checks
-- amount, currency and status. Read-only, so STABLE.
-- Down: supabase/rollbacks/20261211000124_payments_to_verify.down.sql

create or replace function public.service_payments_to_verify(
  p_min_age interval default interval '3 minutes',
  p_max_age interval default interval '24 hours',
  p_limit   integer  default 50
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(r.row order by r.created_at), '[]'::jsonb)
    from (
      select p.created_at,
             jsonb_build_object(
               'payment_id',   p.id,
               'purpose',      p.purpose,
               'status',       p.status,
               'amount_minor', p.amount_minor,
               'created_at',   p.created_at,
               'tx_refs', (
                 select coalesce(jsonb_agg(distinct t.tx_ref), '[]'::jsonb)
                   from (
                     select p.tx_ref as tx_ref where p.tx_ref is not null
                     union
                     select a.tx_ref from public.payment_attempts a
                      where a.payment_id = p.id and a.tx_ref is not null
                   ) t
               )
             ) as row
        from public.payments p
       where p.status in ('pending', 'pending_payment', 'processing')
         and p.created_at <= timezone('utc', now()) - p_min_age
         and p.created_at >  timezone('utc', now()) - p_max_age
         and (p.tx_ref is not null
              or exists (select 1 from public.payment_attempts a where a.payment_id = p.id))
       order by p.created_at
       limit greatest(p_limit, 1)
    ) r;
$$;

revoke all on function public.service_payments_to_verify(interval, interval, integer) from public, anon, authenticated;
grant execute on function public.service_payments_to_verify(interval, interval, integer) to service_role;
