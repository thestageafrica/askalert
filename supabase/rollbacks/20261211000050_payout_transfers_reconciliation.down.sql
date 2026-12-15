-- Rollback for 20261211000050_payout_transfers_reconciliation.sql
do $o$ begin perform cron.unschedule('askalert-flag-unsettled-payouts'); exception when others then null; end $o$;
drop function if exists public.service_vendor_bank_set_beneficiary(uuid, text);
drop function if exists public.admin_payout_reconciliation(text);
drop function if exists public.flag_unsettled_payouts();
drop function if exists public.service_payout_record_settlement(text, integer, text);
drop function if exists public.service_payout_transfer_event(text, text, text);
drop function if exists public.service_payout_transfer_result(uuid, text, text, text);
drop function if exists public.service_payout_transfer_claim(integer, integer);
drop trigger if exists payouts_choose_method on public.payouts;
drop function if exists public.payouts_choose_method();
drop function if exists public.payout_transfers_allowed();
-- admin_retry_payout returns to the earlier definition (status back to pending only).
create or replace function public.admin_retry_payout(p_payout_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_p public.payouts;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found or v_p.status <> 'failed' then
    raise exception 'payout_not_retryable' using errcode = '22023';
  end if;
  update public.payouts set status = 'pending', failure_reason = null where id = p_payout_id;
  return jsonb_build_object('ok', true, 'status', 'pending');
end; $$;
alter table public.vendor_bank_accounts drop column if exists transfer_beneficiary_ref;
alter table public.payouts
  drop column if exists attempts, drop column if exists definite_failures,
  drop column if exists next_attempt_at, drop column if exists lease_until,
  drop column if exists last_error_code, drop column if exists provider_transfer_id,
  drop column if exists settled_minor, drop column if exists settled_at,
  drop column if exists reconcile_state;
alter table public.booking_policy_settings
  drop column if exists payout_transfer_max_attempts, drop column if exists payout_settle_after_days;
