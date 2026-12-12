-- =============================================================================
-- The buyer's receipt no longer shows AskAlert's commission or what the vendor receives.
-- The vendor and admins still get the full receipt. The VAT line stays: the buyer pays it.
-- Down: supabase/rollbacks/20261211000024_buyer_receipt_no_commission.down.sql
-- =============================================================================
alter function public.get_payment_receipt(uuid) rename to get_payment_receipt_full;
revoke all on function public.get_payment_receipt_full(uuid) from public, anon, authenticated;
grant execute on function public.get_payment_receipt_full(uuid) to service_role;

create or replace function public.get_payment_receipt(p_payment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_full jsonb := public.get_payment_receipt_full(p_payment_id);
  v_buyer boolean;
begin
  select (p.buyer_user_id = auth.uid()) into v_buyer from public.payments p where p.id = p_payment_id;
  if coalesce(v_buyer, false) and not public.is_admin() then
    return v_full - 'commission_minor' - 'vendor_amount_minor';
  end if;
  return v_full;
end;
$$;
revoke all on function public.get_payment_receipt(uuid) from public, anon;
grant execute on function public.get_payment_receipt(uuid) to authenticated;
