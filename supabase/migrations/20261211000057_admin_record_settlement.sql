-- =============================================================================
-- Admin records what the provider settled for a payout, read from the provider's statement.
-- Until the provider's settlement report is wired in, this is how a split payout gets reconciled.
-- Same rules as the automatic path: equal amount = matched and paid, different = kept open + alert.
-- Down: supabase/rollbacks/20261211000057_admin_record_settlement.down.sql
-- =============================================================================
create or replace function public.admin_record_payout_settlement(p_payout_id uuid, p_amount_minor integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text;
  v_out jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor < 0 then
    raise exception 'invalid_amount';
  end if;
  select reference into v_ref from public.payouts where id = p_payout_id and method = 'direct_split';
  if v_ref is null then
    raise exception 'payout_not_found';
  end if;
  v_out := public.service_payout_record_settlement(v_ref, p_amount_minor, null);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'admin'), 'payout_settlement_recorded', 'payouts', p_payout_id,
          jsonb_build_object('amount_minor', p_amount_minor, 'state', v_out->>'state'));
  return v_out;
end;
$$;
revoke all on function public.admin_record_payout_settlement(uuid, integer) from public, anon;
grant execute on function public.admin_record_payout_settlement(uuid, integer) to authenticated;
