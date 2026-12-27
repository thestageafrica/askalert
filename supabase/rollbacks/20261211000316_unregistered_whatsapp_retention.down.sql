-- Stops the nightly deletion. What it deleted stays deleted; kept opt-out hashes are put back on numbers still on file.
do $do$ begin
  perform cron.unschedule(jobname) from cron.job where jobname = 'askalert-unregistered-whatsapp-purge';
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end $do$;
create or replace function public.whatsapp_identity_ensure(
  p_phone_e164 text,
  p_phone_hash text,
  p_profile_name text,
  p_inbound_at timestamptz,
  p_consent_version text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.whatsapp_identities;
  v_created boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('wa:' || p_phone_e164));

  insert into public.whatsapp_identities (phone_e164, phone_hash, wa_profile_name, last_inbound_at, opted_in_at, consent_version)
  values (p_phone_e164, p_phone_hash, p_profile_name, p_inbound_at, p_inbound_at, p_consent_version)
  on conflict (phone_e164) do nothing
  returning * into v_row;

  if found then
    v_created := true;
  else
    update public.whatsapp_identities
       set wa_profile_name = coalesce(p_profile_name, wa_profile_name),
           last_inbound_at = p_inbound_at,
           phone_hash = p_phone_hash
     where phone_e164 = p_phone_e164
    returning * into v_row;
  end if;

  -- The number may already be verified on an account.
  if v_row.user_id is null then
    perform public.link_whatsapp_identity_to_user(v_row.id, p.user_id)
       from public.verified_phones p where p.phone_e164 = v_row.phone_e164 and p.released_at is null;
    if found then
      select * into v_row from public.whatsapp_identities where id = v_row.id;
    end if;
  end if;

  return jsonb_build_object('identity', to_jsonb(v_row), 'created', v_created);
end;
$$;

update public.whatsapp_identities i set opted_out_at = o.opted_out_at from public.whatsapp_optouts o
 where o.phone_hash = i.phone_hash and i.opted_out_at is null;
drop trigger if exists whatsapp_identities_forget_optout on public.whatsapp_identities;
drop function if exists public.whatsapp_forget_optout();
drop function if exists public.whatsapp_purge_unregistered(timestamptz, integer);
-- The opt-out table stays: dropping it would forget who said STOP.
drop table if exists public.whatsapp_purge_daily;
delete from public.app_settings where key = 'whatsapp.unregistered_retention_days';
