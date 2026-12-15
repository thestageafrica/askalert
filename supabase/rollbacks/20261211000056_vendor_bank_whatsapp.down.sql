-- Rollback for 20261211000056_vendor_bank_whatsapp.sql
drop function if exists public.service_vendor_bank_answer(uuid, uuid, boolean);
drop function if exists public.service_vendor_bank_pending_set(uuid, text, text);
alter table public.vendor_bank_checks
  drop column if exists channel, drop column if exists pending_subaccount_ref, drop column if exists pending_beneficiary_ref;
