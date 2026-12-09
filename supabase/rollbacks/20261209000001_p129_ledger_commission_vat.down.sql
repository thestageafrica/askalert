-- Rollback: Prompt 129 — ledger, commission and VAT (Phase 12)
-- WARNING: drops rate_settings table and new columns on payments/ledger_entries/payouts.

-- Functions
drop function if exists public.admin_ledger_integrity_check();
drop function if exists public.admin_vat_summary(date, date);
drop function if exists public.admin_revenue_report(text, date, date);
drop function if exists public.get_vendor_earnings_statement(uuid, timestamptz, timestamptz);
drop function if exists public.get_payment_receipt(uuid);
drop function if exists public.write_payment_ledger_group(uuid, integer, integer);
drop function if exists public.assert_ledger_group_balanced(uuid);
drop function if exists public.split_payment(integer, text, jsonb, integer, integer);
drop function if exists public.admin_get_rate_settings_history(integer);
drop function if exists public.admin_update_rate_settings(jsonb, timestamptz, text);
drop function if exists public.get_active_rate_settings();
drop function if exists public.ledger_entries_immutable();

-- Ledger immutability triggers
drop trigger if exists ledger_entries_no_delete on public.ledger_entries;
drop trigger if exists ledger_entries_no_update on public.ledger_entries;

-- Payout columns
alter table public.payouts
  drop column if exists reference,
  drop column if exists stage,
  drop column if exists method;

drop index if exists public.payouts_reference_uidx;

-- Ledger columns
alter table public.ledger_entries
  drop column if exists memo_code,
  drop column if exists credit_minor,
  drop column if exists debit_minor,
  drop column if exists entry_group_id;

drop index if exists public.ledger_entries_group_idx;

-- Payment columns
alter table public.payments
  drop column if exists refunded_at,
  drop column if exists vendor_amount_minor,
  drop column if exists vat_minor,
  drop column if exists commission_minor,
  drop column if exists vat_pct_snapshot,
  drop column if exists commission_pct_snapshot,
  drop column if exists processor_fee_minor;

-- Restore purpose constraint without change_order.
alter table public.payments drop constraint if exists payments_purpose_check;
alter table public.payments add constraint payments_purpose_check
  check (purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone',
    'booking_fee', 'service_payment', 'inspection_balance',
    'plan', 'buyer_starter', 'vendor_pro', 'credit_topup'
  ));

-- Vendor VAT fields
alter table public.vendor_profiles
  drop column if exists vat_number,
  drop column if exists vat_registered;

-- rate_settings table
drop table if exists public.rate_settings;

-- Notification templates added in this migration
delete from public.notification_templates
where event_key in ('payment.refund', 'admin.rate_settings_changed');
