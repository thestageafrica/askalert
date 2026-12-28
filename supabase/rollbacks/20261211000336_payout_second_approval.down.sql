-- Removes the second-approver rule and its records.
drop trigger payouts_second_approval on public.payouts;
drop trigger payouts_void_approval on public.payouts;
drop trigger vendor_bank_void_approval on public.vendor_bank_accounts;
CREATE OR REPLACE FUNCTION public.release_due_payouts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.booking_policy_settings;
  v_p record;
  v_n integer := 0;
  v_vendor_user uuid;
  v_route text := public.payout_default_route();
begin
  select * into s from public.booking_policy_settings where id = 'default';
  if s.payout_release_mode <> 'automatic' then
    return 0;
  end if;
  for v_p in
    select * from public.payouts
     where status = 'pending' and not frozen and not public.payout_awaits_settlement(payment_id) and failure_reason is null
       and not public.vendor_bank_payouts_paused(vendor_profile_id)
       and eligible_at is not null and eligible_at <= timezone('utc', now())
     order by eligible_at
     for update skip locked
  loop
    if not public.payout_is_split(v_p.id) then
      if v_route = 'transfer' and not exists (
           select 1 from public.vendor_bank_accounts a
            where a.vendor_profile_id = v_p.vendor_profile_id and a.name_match = 'match'
              and a.confirmed_at is not null and a.transfer_beneficiary_ref is not null) then
        continue;
      end if;
      if v_route = 'manual' and (v_p.transfer_unsure or v_p.provider_transfer_id is not null) then
        continue;
      end if;
      update public.payouts set method = case v_route when 'transfer' then 'transfer' else 'direct_split' end where id = v_p.id;
    end if;
    if not public.payout_fee_apply(v_p.id) then continue; end if;
    update public.payouts
       set status = 'processing', released_at = timezone('utc', now()), release_note = 'automatic'
     where id = v_p.id;
    if v_p.booking_id is not null then
      perform public.booking_write_event(v_p.booking_id, 'payout_released', 'system', v_p.amount_minor,
        jsonb_build_object('stage', v_p.stage), 'payout_released:' || v_p.id::text);
    end if;
    select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
    if v_vendor_user is not null then
      perform public.notify(v_vendor_user::text, 'vendor', 'payout.processing',
        jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
        null, 'payout_processing:' || v_p.id::text, v_p.id::text, null);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.service_payout_transfer_event(p_reference text, p_status text, p_provider_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payouts;
begin
  if auth.role() is not null and auth.role() <> 'service_role' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into p from public.payouts where reference = regexp_replace(coalesce(p_reference, ''), '-a[0-9]+$', '') for update;
  -- The money moved although this payout was no longer waiting for an answer: record it, so nobody pays again.
  if p.id is not null and upper(coalesce(p_status, '')) in ('SUCCESSFUL', 'SUCCESS', 'COMPLETED') then
    if p.status in ('pending', 'failed') then
      update public.payouts set status = 'pending', failure_reason = null, method = 'transfer' where id = p.id;
      perform public.payout_fee_apply(p.id);
      update public.payouts set status = 'processing', released_at = timezone('utc', now()) where id = p.id;
      return public.service_mark_payout_paid(p.id, p_provider_id);
    end if;
    if p.status = 'cancelled' or (p.status = 'paid' and p.manual_reference is not null) then
      perform public.notify_admins(
        'system', 'A vendor may have been paid twice',
        'Flutterwave reports a transfer succeeded for a payout that was paid by hand or cancelled. Check the statement.',
        'payout', p.id::text, '/admin/payments/',
        'payout_double:' || p.id::text, 'all', null, 'admin_operations');
      return jsonb_build_object('ok', true, 'alert', 'check_double_payment');
    end if;
  end if;
  return public.service_payout_transfer_event_pre288(p_reference, p_status, p_provider_id);
end;
$function$;

drop function public.admin_release_payout(uuid, text, text);
alter function public.admin_release_payout_pre336(uuid, text, text) rename to admin_release_payout;
revoke all on function public.admin_release_payout(uuid, text, text) from public, anon;
grant execute on function public.admin_release_payout(uuid, text, text) to authenticated, service_role;
drop function public.admin_approve_payout(uuid), public.admin_reject_payout_approval(uuid, text),
  public.admin_cancel_payout_approval(uuid), public.admin_payout_approvals(uuid[]),
  public.admin_set_payout_approval_settings(boolean, bigint, integer, text), public.payout_release_trial(uuid, text, text),
  public.totp_entered_recently(), public.payouts_second_approval_guard(), public.payouts_void_stale_approval(),
  public.bank_void_stale_approval(), public.payout_approval_void(uuid, text), public.payout_approvals_expire(),
  public.payout_approval_audit(text, public.payout_approvals), public.payout_approval_bank_version(uuid),
  public.payout_approval_settlement(uuid);
drop table public.payout_approvals, public.payout_approval_settings;
notify pgrst, 'reload schema';
