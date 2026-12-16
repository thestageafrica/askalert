-- Flutterwave refuses to create a subaccount without business_email ("business_email is required"),
-- so every payout account setup (web and WhatsApp) failed at that step. The bank context now carries
-- the vendor's sign-in email; the functions fall back to the support address when there is none.
-- Same signature as before. Down: supabase/rollbacks/20261211000063_bank_context_email.down.sql

create or replace function public.service_vendor_bank_context(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  vp      public.vendor_profiles;
  v_phone text;
  v_email text;
begin
  select * into vp from public.vendor_profiles where user_id = p_user_id;
  if not found then
    return jsonb_build_object('vendor', false);
  end if;
  select phone_e164 into v_phone from public.profiles where id = p_user_id;
  select nullif(btrim(email), '') into v_email from auth.users where id = p_user_id;
  if v_email is not null and position('@' in v_email) = 0 then v_email := null; end if;
  return jsonb_build_object(
    'vendor', true,
    'vendor_profile_id', vp.id,
    'identity_ok', vp.identity_check_status in ('matched', 'manual', 'mismatch_final'),
    'verified_names', to_jsonb(array_remove(array[nullif(btrim(vp.legal_name), ''), nullif(btrim(vp.business_name), '')], null)),
    'business_name', coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''), 'AskAlert vendor'),
    'phone', v_phone,
    'email', v_email);
end;
$$;

revoke all on function public.service_vendor_bank_context(uuid) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_context(uuid) to service_role;
