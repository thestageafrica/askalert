-- Rollback for migration 124.
drop function if exists public.service_payments_to_verify(interval, interval, integer);
