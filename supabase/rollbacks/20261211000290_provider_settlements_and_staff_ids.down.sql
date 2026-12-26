-- Rollback of migration 290. Staff ids on payouts become selectable again, as before.
drop function if exists public.admin_provider_settlements(text);
drop function if exists public.admin_payout_staff(uuid[]);
grant select on public.payouts to authenticated, anon;
grant execute on function public.get_vendor_payout_detail(uuid) to authenticated;
