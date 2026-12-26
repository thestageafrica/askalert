-- Rollback of migration 286: the earlier functions return under their names.

drop function if exists public.admin_payout_reconciliation(text);
alter function public.admin_payout_reconciliation_pre286(text) rename to admin_payout_reconciliation;
revoke all on function public.admin_payout_reconciliation(text) from public, anon, authenticated;
grant execute on function public.admin_payout_reconciliation(text) to authenticated, service_role;

drop function if exists public.admin_record_payout_settlement(uuid, integer);
alter function public.admin_record_payout_settlement_pre286(uuid, integer) rename to admin_record_payout_settlement;
revoke all on function public.admin_record_payout_settlement(uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_record_payout_settlement(uuid, integer) to authenticated, service_role;

drop function if exists public.service_payout_record_settlement(text, integer, text);
alter function public.service_payout_record_settlement_pre286(text, integer, text) rename to service_payout_record_settlement;
revoke all on function public.service_payout_record_settlement(text, integer, text) from public, anon, authenticated;
grant execute on function public.service_payout_record_settlement(text, integer, text) to service_role;

do $do$
declare
  v_def text := pg_get_functiondef('public.flag_unsettled_payouts()'::regprocedure);
begin
  execute replace(v_def, 'public.payout_is_split(id) and', 'method = ''direct_split'' and');
end $do$;

drop function if exists public.admin_record_provider_settlement(uuid, integer);
drop function if exists public.provider_expected_minor(uuid);
drop function if exists public.payout_is_split(uuid);
alter table public.payments drop column if exists provider_split;
