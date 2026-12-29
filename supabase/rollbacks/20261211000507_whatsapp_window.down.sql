-- Takes back 20261211000507_whatsapp_window.sql
drop trigger if exists whatsapp_window_signal on public.whatsapp_identities;
drop function if exists public.admin_whatsapp_window_stats(integer);
drop function if exists public.whatsapp_hi_opens_window(uuid);
drop function if exists public.whatsapp_window_tap(text, text);
drop function if exists public.my_whatsapp_window(text);
drop function if exists public.whatsapp_window_signal();
drop function if exists public.whatsapp_can_reply_to(uuid);
drop function if exists public.record_whatsapp_reach(text, text[]);
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'whatsapp_window_signals') then
    alter publication supabase_realtime drop table public.whatsapp_window_signals;
  end if;
end;
$$;
drop table if exists public.whatsapp_window_signals, public.whatsapp_window_mutes, public.whatsapp_window_taps, public.whatsapp_reply_reach;
delete from public.price_settings where grp = 'window';
delete from public.feature_switches where key = 'window_prompt_enabled';

CREATE OR REPLACE FUNCTION public.whatsapp_identity_ensure(p_phone_e164 text, p_phone_hash text, p_profile_name text, p_inbound_at timestamp with time zone, p_consent_version text, p_bsuid_hash text DEFAULT NULL::text, p_bsuid_sealed text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_row public.whatsapp_identities;
  v_by_id public.whatsapp_identities;
  v_created boolean := false;
  v_bsuid text := p_bsuid_hash;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if public.wa_is_username(p_phone_e164) <> (p_phone_hash is null) or (p_phone_hash is null and p_bsuid_hash is null) then
    raise exception 'invalid_sender' using errcode = '22023';
  end if;
  if p_bsuid_hash is not null then perform pg_advisory_xact_lock(hashtext('wa:' || p_bsuid_hash)); end if;
  perform pg_advisory_xact_lock(hashtext('wa:' || p_phone_e164));

  select * into v_row from public.whatsapp_identities where phone_e164 = p_phone_e164;
  if p_bsuid_hash is not null then
    select * into v_by_id from public.whatsapp_identities where bsuid_hash = p_bsuid_hash;
    if v_by_id.id is null then
      -- Two IDs cannot share a key; if they ever did, they are still two people.
      if v_row.id is not null and p_phone_hash is null and v_row.bsuid_hash is distinct from p_bsuid_hash then
        raise exception 'sender_key_taken' using errcode = '23505';
      end if;
    elsif p_phone_hash is null or v_by_id.id = v_row.id then
      v_row := v_by_id;
    elsif v_row.id is null then
      if public.wa_is_username(v_by_id.phone_e164) then
        -- When the number is another account's, the person stays the one their ID says.
        v_row := v_by_id;
        if public.wa_identity_take_number(v_by_id.phone_e164, p_phone_e164) then
          update public.whatsapp_identities set phone_e164 = p_phone_e164, phone_hash = p_phone_hash where id = v_by_id.id returning * into v_row;
        end if;
      else
        -- The ID is already tied to another number: this number stands alone.
        v_bsuid := null;
      end if;
    elsif public.wa_identity_join(v_row.id, v_by_id.id) then
      select * into v_row from public.whatsapp_identities where id = v_row.id;
    else
      -- Two accounts: never joined. The number decides, as it always has.
      v_bsuid := null;
    end if;
  end if;

  if v_row.id is null then
    v_created := true;
    -- A number or ID that opted out and was later deleted is still opted out.
    insert into public.whatsapp_identities (phone_e164, phone_hash, bsuid_hash, bsuid_sealed, wa_profile_name, last_inbound_at, opted_in_at, consent_version, opted_out_at)
    values (p_phone_e164, p_phone_hash, v_bsuid, case when v_bsuid is not null then p_bsuid_sealed end, p_profile_name, p_inbound_at, p_inbound_at, p_consent_version,
            (select min(o.opted_out_at) from public.whatsapp_optouts o where o.phone_hash in (p_phone_hash, p_bsuid_hash)))
    returning * into v_row;
  else
    update public.whatsapp_identities
       set wa_profile_name = coalesce(p_profile_name, wa_profile_name), last_inbound_at = p_inbound_at,
           bsuid_hash = coalesce(v_bsuid, bsuid_hash), bsuid_sealed = case when v_bsuid is not null then coalesce(p_bsuid_sealed, bsuid_sealed) else bsuid_sealed end
     where id = v_row.id
    returning * into v_row;
  end if;

  -- The number or ID may already be verified on an account.
  if v_row.user_id is null or exists (select 1 from public.verified_phones p join public.profiles r on r.id = p.user_id
       where p.phone_e164 = v_row.phone_e164 and p.released_at is null and not public.wa_is_username(p.phone_e164) and r.phone_e164 is null) then
    perform public.link_whatsapp_identity_to_user(v_row.id, p.user_id)
       from public.verified_phones p where p.phone_e164 = v_row.phone_e164 and p.released_at is null;
    if found then
      select * into v_row from public.whatsapp_identities where id = v_row.id;
    end if;
  end if;

  return jsonb_build_object('identity', to_jsonb(v_row) - 'bsuid_hash' - 'bsuid_sealed', 'created', v_created);
end;
$function$;


notify pgrst, 'reload schema';
