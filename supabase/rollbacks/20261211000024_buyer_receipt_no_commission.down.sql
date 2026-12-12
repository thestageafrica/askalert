-- Rollback of 20261211000024_buyer_receipt_no_commission.sql
drop function if exists public.get_payment_receipt(uuid);
alter function public.get_payment_receipt_full(uuid) rename to get_payment_receipt;
grant execute on function public.get_payment_receipt(uuid) to authenticated;
