-- =============================================================================
-- The bank screens and the WhatsApp bank flow said "verify your identity" for vendors whose
-- identity check was finished another way. The verification rules count matched, manual (an admin
-- passed it) and mismatch_final (the admin decided) as done; the bank rules now do the same.
-- Down: supabase/rollbacks/20261211000059_bank_identity_done.down.sql
-- =============================================================================
create or replace function public.vendor_bank_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  vp    public.vendor_profiles;
  a     public.vendor_bank_accounts;
  c     public.vendor_bank_checks;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into vp from public.vendor_profiles where user_id = v_uid;
  if not found then
    raise exception 'not_a_vendor' using errcode = '42501';
  end if;
  select * into a from public.vendor_bank_accounts where vendor_profile_id = vp.id;
  select * into c from public.vendor_bank_checks
   where vendor_profile_id = vp.id and status in ('pending_review', 'approved', 'rejected')
   order by created_at desc limit 1;
  return jsonb_build_object(
    'identity_ok', vp.identity_check_status in ('matched', 'manual', 'mismatch_final'),
    'account', case when a.vendor_profile_id is null then null else jsonb_build_object(
      'bank_name', a.bank_name, 'account_name', a.account_name, 'last4', a.account_last4,
      'confirmed_at', a.confirmed_at,
      'paused_until', case when a.payouts_paused_until > timezone('utc', now()) then a.payouts_paused_until end) end,
    'review', case when c.id is null then null else jsonb_build_object(
      'check_id', c.id, 'status', c.status, 'bank_name', c.bank_name, 'last4', c.account_last4,
      'resolved_name', c.resolved_name, 'note', c.review_note,
      'expired', c.expires_at < timezone('utc', now()) and c.status = 'approved') end);
end;
$$;

create or replace function public.service_vendor_bank_context(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  vp      public.vendor_profiles;
  v_phone text;
begin
  select * into vp from public.vendor_profiles where user_id = p_user_id;
  if not found then
    return jsonb_build_object('vendor', false);
  end if;
  select phone_e164 into v_phone from public.profiles where id = p_user_id;
  return jsonb_build_object(
    'vendor', true,
    'vendor_profile_id', vp.id,
    'identity_ok', vp.identity_check_status in ('matched', 'manual', 'mismatch_final'),
    'verified_names', to_jsonb(array_remove(array[nullif(btrim(vp.legal_name), ''), nullif(btrim(vp.business_name), '')], null)),
    'business_name', coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''), 'AskAlert vendor'),
    'phone', v_phone);
end;
$$;

create or replace function public.service_vendor_bank_confirm_base(p_check_id uuid, p_subaccount_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c        public.vendor_bank_checks;
  a        public.vendor_bank_accounts;
  vp       public.vendor_profiles;
  v_hours  integer;
  v_change boolean;
  v_until  timestamptz;
begin
  select * into c from public.vendor_bank_checks where id = p_check_id for update;
  if not found or c.status not in ('resolved', 'approved') or c.expires_at <= timezone('utc', now()) then
    raise exception 'check_not_usable' using errcode = '22023';
  end if;
  if c.status = 'resolved' and c.name_match <> 'match' then
    raise exception 'needs_review' using errcode = '22023';
  end if;
  select * into vp from public.vendor_profiles where id = c.vendor_profile_id for update;
  if vp.identity_check_status not in ('matched', 'manual', 'mismatch_final') then
    raise exception 'identity_not_verified' using errcode = '22023';
  end if;

  select bank_change_pause_hours into v_hours from public.booking_policy_settings where id = 'default';
  select * into a from public.vendor_bank_accounts where vendor_profile_id = c.vendor_profile_id for update;
  v_change := found and (a.bank_code <> c.bank_code or a.account_last4 <> c.account_last4);
  v_until := case when v_change and coalesce(v_hours, 48) > 0
                  then timezone('utc', now()) + make_interval(hours => coalesce(v_hours, 48))
                  else a.payouts_paused_until end;

  perform set_config('askalert.bank_internal', 'on', true);
  perform set_config('askalert.vendor_internal', 'on', true);

  insert into public.vendor_bank_accounts as t
    (vendor_profile_id, bank_code, bank_name, account_name, account_last4, subaccount_ref, name_match,
     confirmed_at, changed_at, payouts_paused_until, updated_at)
  values (c.vendor_profile_id, c.bank_code, c.bank_name, c.resolved_name, c.account_last4, p_subaccount_ref,
          c.name_match, timezone('utc', now()), case when v_change then timezone('utc', now()) end, v_until,
          timezone('utc', now()))
  on conflict (vendor_profile_id) do update
    set bank_code = excluded.bank_code, bank_name = excluded.bank_name, account_name = excluded.account_name,
        account_last4 = excluded.account_last4, subaccount_ref = excluded.subaccount_ref,
        name_match = excluded.name_match, confirmed_at = excluded.confirmed_at,
        changed_at = case when v_change then timezone('utc', now()) else t.changed_at end,
        payouts_paused_until = excluded.payouts_paused_until, updated_at = excluded.updated_at;

  insert into public.vendor_payout_details (vendor_profile_id, bank_name, account_name, account_number_last4, updated_at)
  values (c.vendor_profile_id, c.bank_name, c.resolved_name, c.account_last4, timezone('utc', now()))
  on conflict (vendor_profile_id) do update
    set bank_name = excluded.bank_name, account_name = excluded.account_name,
        account_number_last4 = excluded.account_number_last4, updated_at = excluded.updated_at;

  update public.vendor_profiles
     set flutterwave_subaccount_id = coalesce(p_subaccount_ref, flutterwave_subaccount_id),
         payout_status = 'verified'
   where id = c.vendor_profile_id;
  update public.vendor_bank_checks set status = 'confirmed', confirmed_at = timezone('utc', now()) where id = c.id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (vp.user_id::text, case when v_change then 'vendor_bank_changed' else 'vendor_bank_confirmed' end,
          'vendor_bank_accounts', c.vendor_profile_id,
          jsonb_build_object('check_id', c.id, 'bank_code', c.bank_code, 'last4', c.account_last4,
                             'name_match', c.name_match, 'paused_until', v_until));

  perform public.notify(vp.user_id::text, 'vendor',
    case when v_change then 'vendor_bank_changed' else 'vendor_bank_confirmed' end,
    jsonb_build_object('hours', coalesce(v_hours, 48)), null, 'vendor_bank_' || c.id::text,
    c.vendor_profile_id::text, null);

  return jsonb_build_object('ok', true, 'changed', v_change,
    'paused_until', case when v_change then v_until end);
end;
$$;
