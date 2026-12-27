-- Puts back 24-hour claim links and no reminders.
do $do$ begin
  perform cron.unschedule(jobname) from cron.job where jobname = 'askalert-account-link-reminders';
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end $do$;
drop trigger if exists requests_start_account_reminders on public.requests;
drop function if exists public.whatsapp_start_account_reminders();
drop function if exists public.whatsapp_run_account_reminders(timestamptz, integer);
alter table public.whatsapp_identities drop column if exists account_reminder_anchor, drop column if exists account_reminders_sent;
delete from public.whatsapp_templates where name = 'askalert_account_link_reminder' and status = 'draft';
delete from public.app_settings where key = 'whatsapp.claim_link_days';

CREATE OR REPLACE FUNCTION public.create_whatsapp_claim_token(p_identity_id uuid, p_purpose text DEFAULT 'buyer_claim'::text, p_vendor_draft_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_identity record;
  v_raw_token text;
  v_hash text;
  v_expires timestamptz := timezone('utc', now()) + interval '24 hours';
  v_id uuid;
begin
  if p_purpose not in ('buyer_claim', 'vendor_onboarding') then
    raise exception 'invalid_claim_purpose';
  end if;

  select id, phone_e164
    into v_identity
    from public.whatsapp_identities
   where id = p_identity_id;

  if not found then
    raise exception 'identity_not_found';
  end if;

  v_raw_token := encode(extensions.gen_random_bytes(24), 'hex');
  v_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');

  insert into public.whatsapp_claim_tokens (
    whatsapp_identity_id,
    phone_e164,
    token_hash,
    purpose,
    vendor_draft_id,
    expires_at
  )
  values (
    v_identity.id,
    v_identity.phone_e164,
    v_hash,
    p_purpose,
    p_vendor_draft_id,
    v_expires
  )
  returning id into v_id;

  return jsonb_build_object(
    'id', v_id,
    'token', v_raw_token,
    'purpose', p_purpose,
    'expires_at', v_expires
  );
end;
$function$
;
