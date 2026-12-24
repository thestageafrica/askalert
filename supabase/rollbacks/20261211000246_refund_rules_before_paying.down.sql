-- Rollback of migration 246.
drop function if exists public.get_refund_rules(uuid, uuid);
