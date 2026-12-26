-- Rollback of migration 289. The record of who handled each payout is dropped; audit_log keeps its entries.
drop function if exists public.admin_payout_reconciliation(text);
alter function public.admin_payout_reconciliation_pre289(text) rename to admin_payout_reconciliation;
grant execute on function public.admin_payout_reconciliation(text) to authenticated, service_role;

drop function if exists public.admin_payout_handling(uuid[]);
drop trigger if exists payouts_audit_handling on public.payouts;
drop trigger if exists payouts_record_handling on public.payouts;
drop function if exists public.payouts_audit_handling();
drop function if exists public.payouts_record_handling();
alter table public.payouts
  drop column if exists handled_method, drop column if exists handled_by,
  drop column if exists handled_by_schedule, drop column if exists handled_at;
