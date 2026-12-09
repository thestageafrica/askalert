-- Rollback: 20261209000004
-- Remove the corrective rate_settings row added by this migration.
-- This restores whichever row was active before (which had prices_include_vat = true).

delete from public.rate_settings
where note = 'Fix VAT to exclusive — P129D phase correction';
