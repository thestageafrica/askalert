-- Rollback for 20260407000001_flw_checkout_p121.sql

-- Remove cron job.
select cron.unschedule('reconcile-stuck-payments');

-- Remove functions added.
drop function if exists public.service_reconcile_stuck_payments();
drop function if exists public.buyer_poll_payment_status(uuid);
drop function if exists public.buyer_initiate_plan_payment(text, text);
drop function if exists public.service_set_payment_checkout_url(uuid, text, text);
drop function if exists public.service_assign_plan_on_purchase(uuid, text, text, integer, uuid);

-- Restore service_confirm_payment_verified without notify() calls.
-- (run the previous version from the p88 migration if needed)

-- Restore service_apply_flutterwave_charge without 6-arg version.
drop function if exists public.service_apply_flutterwave_charge(text, text, text, integer, text, text);

-- Remove new notification templates.
delete from public.notification_templates
  where event_key in (
    'payment.receipt', 'payment.failed', 'purchase.confirmed',
    'booking.paid', 'admin.ops_alert'
  );

-- Restore payments.purpose constraint.
alter table public.payments
  drop constraint if exists payments_purpose_check;

alter table public.payments
  add constraint payments_purpose_check
  check (purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone', 'plan'
  ));
