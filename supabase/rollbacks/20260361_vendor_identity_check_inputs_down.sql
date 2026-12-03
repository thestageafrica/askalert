-- Rolls back 20260361000002_vendor_identity_check_inputs.sql
-- Run this before 20260361_vendor_verification_rules_down.sql.
drop function if exists public.record_vendor_identity_check(uuid, text);
drop function if exists public.vendor_identity_state(uuid);
drop function if exists public.vendor_identity_check_inputs(uuid);
drop function if exists public.record_vendor_identity_liveness(uuid, text);
drop table if exists private.vendor_identity_liveness;
