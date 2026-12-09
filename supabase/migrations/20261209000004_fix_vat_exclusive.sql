-- Migration: 20261209000004
-- Fix VAT to be exclusive (added on top of plan/credit prices).
-- The initial rate_settings row had prices_include_vat = false (the default),
-- but a subsequent admin update set it to true. Insert a corrective row so
-- buyer_starter, vendor_pro, and credit_topup invoices show VAT added on top
-- of the stated price, not extracted from it.

insert into public.rate_settings (
  effective_from,
  commission_pct,
  vat_enabled,
  vat_pct,
  prices_include_vat,
  note
)
select
  timezone('utc', now()),
  commission_pct,
  vat_enabled,
  vat_pct,
  false,   -- exclusive: VAT is added on top of plan/credit prices
  'Fix VAT to exclusive — P129D phase correction'
from public.rate_settings
order by effective_from desc
limit 1
on conflict (effective_from) do nothing;
