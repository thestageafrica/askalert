-- Rollback: remove new purpose values, re-narrow constraint
-- Note: does NOT remove columns (data loss risk) or revert backfilled rows.
alter table public.payments
  drop constraint if exists payments_purpose_check;

alter table public.payments
  add constraint payments_purpose_check
  check (purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone', 'plan',
    'buyer_starter', 'vendor_pro', 'credit_topup'
  ));
