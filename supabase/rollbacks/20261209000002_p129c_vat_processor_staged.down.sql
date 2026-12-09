-- Rollback: Prompt 129C — VAT, processor fees, staged payment fee
-- Removes everything added by 20261209000002_p129c_vat_processor_staged.sql

drop function if exists public.admin_fees_report(timestamptz, timestamptz);
drop function if exists public.admin_vat_report(text, timestamptz, timestamptz);
drop function if exists public.get_vendor_payout_detail(uuid);
drop function if exists public.get_buyer_invoice(uuid);
drop function if exists public.record_payout_fee(uuid, integer, text, text);
drop function if exists public.record_collection_fee(uuid, integer, text);
drop function if exists public.write_refund_ledger_group(uuid, uuid, integer, text);
drop function if exists public.write_staged_fee_ledger_group(uuid);
drop function if exists public.write_plan_payment_ledger_group(uuid);
drop function if exists public.compute_staged_fee(integer, jsonb);
drop function if exists public.compute_vat_split(integer, numeric, boolean);
drop function if exists public.get_next_credit_note_number(integer);
drop function if exists public.get_next_invoice_number(integer);

drop table if exists public.invoice_sequences;
drop table if exists public.processor_fees;

-- Remove new columns from refunds
alter table public.refunds
  drop column if exists credit_note_number,
  drop column if exists vat_refund_minor,
  drop column if exists net_refund_minor,
  drop column if exists rates_snapshot;

-- Remove new columns from payments
alter table public.payments
  drop column if exists net_minor,
  drop column if exists gross_minor,
  drop column if exists staged_payment_fee_minor,
  drop column if exists invoice_number,
  drop column if exists credit_note_number,
  drop column if exists rates_snapshot;

-- Restore purpose constraint without staged_fee
alter table public.payments drop constraint if exists payments_purpose_check;
alter table public.payments add constraint payments_purpose_check
  check (purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone',
    'booking_fee', 'service_payment', 'inspection_balance', 'change_order',
    'plan', 'buyer_starter', 'vendor_pro', 'credit_topup'
  ));

-- Remove new rate_settings columns
alter table public.rate_settings
  drop column if exists payout_fee_bearer,
  drop column if exists staged_fee_pct,
  drop column if exists staged_fee_min_minor,
  drop column if exists staged_fee_max_minor,
  drop column if exists vat_on_credits_timing;

-- Remove notification templates
delete from public.notification_templates
where event_key in (
  'payment.received_with_invoice',
  'vendor.payout_sent',
  'admin.setting_changed',
  'buyer.staged_fee_refunded'
);

-- Remove app_settings keys
delete from public.app_settings
where key in (
  'payment.staged_strategies_enabled',
  'payment.vat_on_credits_timing'
);
