-- Rollback Prompt 88 money lifecycle.

drop function if exists public.buyer_get_invoice(uuid);
drop function if exists public.admin_set_vendor_subaccount(uuid, text);
drop function if exists public.service_set_vendor_subaccount(uuid, text);
drop function if exists public.admin_save_payment_provider_settings(jsonb);
drop function if exists public.admin_get_payment_provider_settings();
drop function if exists public.admin_list_claims(text, integer, integer);
drop function if exists public.admin_list_payouts(text, integer, integer);
drop function if exists public.admin_list_payments(text, integer, integer);
drop function if exists public.admin_resolve_claim(uuid, text, text, integer);
drop function if exists public.vendor_mark_booking_completed(uuid);
drop function if exists public.buyer_checkout_quote(uuid, text);
drop function if exists public.service_apply_flutterwave_charge(text, text, text, integer, text);
drop function if exists public.buyer_sandbox_complete_payment(uuid);
drop function if exists public.buyer_initiate_booking_payment(uuid, text);
drop function if exists public.service_confirm_payment_verified(uuid, text, text, text);
drop function if exists public.money_direct_split(integer, numeric, integer, text);

-- Restore prior buyer_confirm_job_done from Prompt 66 behaviour is not re-applied here;
-- re-run 20260366000001 fragment if a full restore is required.

drop table if exists public.invoices;
drop sequence if exists public.invoice_number_seq;
drop table if exists public.payouts;
drop table if exists public.refunds;
drop table if exists public.ledger_entries;
drop table if exists public.payment_events;
drop table if exists public.payment_provider_settings;

alter table public.claims
  drop column if exists outcome,
  drop column if exists outcome_amount_minor,
  drop column if exists resolved_by,
  drop column if exists resolved_at;

alter table public.bookings
  drop column if exists warranty_starts_at,
  drop column if exists warranty_ends_at,
  drop column if exists completed_at,
  drop column if exists completed_by;

alter table public.vendor_profiles
  drop column if exists flutterwave_subaccount_id;

alter table public.payments
  drop column if exists mode,
  drop column if exists tx_ref,
  drop column if exists idempotency_key,
  drop column if exists split,
  drop column if exists checkout_url,
  drop column if exists verified_at,
  drop column if exists failed_reason;
