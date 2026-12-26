-- Rollback of migration 284: the earlier functions return under their names.

drop function if exists public.admin_payment_margin_report(timestamptz, timestamptz);
alter function public.admin_payment_margin_report_pre284(timestamptz, timestamptz) rename to admin_payment_margin_report;
revoke all on function public.admin_payment_margin_report(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_payment_margin_report(timestamptz, timestamptz) to authenticated, service_role;

drop function if exists public.admin_payout_reconciliation(text);
alter function public.admin_payout_reconciliation_pre284(text) rename to admin_payout_reconciliation;
revoke all on function public.admin_payout_reconciliation(text) from public, anon, authenticated;
grant execute on function public.admin_payout_reconciliation(text) to authenticated, service_role;

drop function if exists public.payment_cost_source(uuid);
drop function if exists public.payment_settlement_info(uuid);
