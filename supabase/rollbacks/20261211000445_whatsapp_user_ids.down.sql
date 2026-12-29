-- Down: WhatsApp user IDs. Stops while anyone is known only by a user ID, because the old table cannot hold them.
do $$
begin
  if exists (select 1 from public.whatsapp_identities where phone_hash is null) then raise exception 'username_accounts_exist'; end if;
  if exists (select 1 from public.verified_phones where phone_e164 like '+999%' and released_at is null) then raise exception 'username_accounts_exist'; end if;
end $$;
drop trigger profiles_no_username_key on public.profiles;
drop function public.profile_no_username_key(), public.whatsapp_sender_key(text), public.wa_identity_join(uuid, uuid), public.wa_identity_take_number(text, text),
  public.whatsapp_identity_ensure(text, text, text, timestamptz, text, text, text), public.whatsapp_record_refused(text, text, text);
delete from public.feature_switches where key = 'whatsapp_bsuid_send';

CREATE OR REPLACE FUNCTION public.whatsapp_identity_ensure(p_phone_e164 text, p_phone_hash text, p_profile_name text, p_inbound_at timestamp with time zone, p_consent_version text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    -- A number that opted out and was later deleted is still opted out.
    update public.whatsapp_identities
       set opted_out_at = (select o.opted_out_at from public.whatsapp_optouts o where o.phone_hash = p_phone_hash)
     where id = v_row.id and exists (select 1 from public.whatsapp_optouts o where o.phone_hash = p_phone_hash)
    returning * into v_row;
    if v_row.id is null then
      select * into v_row from public.whatsapp_identities where phone_e164 = p_phone_e164;
    end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_record_refused(p_reason text, p_stop_phone text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.whatsapp_refused_daily (day, reason, count)
  values ((now() at time zone 'Africa/Lagos')::date, p_reason, 1)
  on conflict (day, reason) do update set count = public.whatsapp_refused_daily.count + 1;
  if p_stop_phone is not null then
    update public.whatsapp_identities set opted_out_at = coalesce(opted_out_at, timezone('utc', now())) where phone_e164 = p_stop_phone;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_forget_optout()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  delete from public.whatsapp_optouts where phone_hash = new.phone_hash;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_purge_unregistered(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 500)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cutoff timestamptz;
  v_i record;
  v_requests uuid[];
  v_threads uuid[];
  v_conversations uuid[];
  v_deleted integer := 0;
  v_failed integer := 0;
  v_summaries integer := 0;
  v_dead integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_cutoff := p_now - make_interval(days => public.usage_setting('unlinked_number_days', 90));

  for v_i in
    select i.id, i.phone_e164, i.phone_hash, i.opted_out_at
      from public.whatsapp_identities i
     where i.user_id is null
       and coalesce(i.last_inbound_at, i.created_at) < v_cutoff
       and not exists (select 1 from public.verified_phones p where p.phone_e164 = i.phone_e164 and p.released_at is null)
       and not exists (select 1 from public.whatsapp_buyers b where b.whatsapp_identity_id = i.id and b.claimed_user_id is not null)
       and not exists (select 1 from public.vendor_whatsapp_links l where l.identity_id = i.id)
       and not exists (select 1 from public.vendor_leads l where l.identity_id = i.id)
       and not exists (
         select 1 from public.requests r
          where (r.whatsapp_identity_id = i.id
                 or r.whatsapp_buyer_id in (select b.id from public.whatsapp_buyers b where b.whatsapp_identity_id = i.id))
            and (r.buyer_user_id is not null
                 or r.status::text not in ('draft', 'needs_clarification', 'waiting_for_account', 'expired', 'cancelled', 'closed')
                 or exists (select 1 from public.inspection_bookings x where x.request_id = r.id)
                 or exists (select 1 from public.deals x where x.request_id = r.id)
                 or exists (select 1 from public.claims x where x.request_id = r.id)
                 or exists (select 1 from public.support_tickets x where x.request_id = r.id)))
     order by coalesce(i.last_inbound_at, i.created_at)
     limit greatest(p_limit, 1)
     for update of i skip locked
  loop
    begin
      if v_i.opted_out_at is not null then
        insert into public.whatsapp_optouts (phone_hash, opted_out_at) values (v_i.phone_hash, v_i.opted_out_at)
        on conflict (phone_hash) do nothing;
      end if;
      v_requests := array(select r.id from public.requests r
                           where r.whatsapp_identity_id = v_i.id
                              or r.whatsapp_buyer_id in (select b.id from public.whatsapp_buyers b where b.whatsapp_identity_id = v_i.id));
      v_threads := array(select t.id from public.threads t where t.whatsapp_identity_id = v_i.id);
      v_conversations := array(
        select c.id from public.conversations c
         where (c.request_id = any (v_requests)
                or exists (select 1 from public.conversation_participants p where p.conversation_id = c.id and p.whatsapp_identity_id = v_i.id))
           and not exists (select 1 from public.conversation_participants p
                            where p.conversation_id = c.id and p.user_id is not null and p.role = 'buyer'));
      delete from public.messages where thread_id = any (v_threads) or conversation_id = any (v_conversations);
      delete from public.conversations where id = any (v_conversations);
      delete from public.requests where id = any (v_requests);
      delete from public.threads where id = any (v_threads);
      delete from public.phone_verify_attempts where sender_phone_e164 = v_i.phone_e164;
      delete from public.whatsapp_identities where id = v_i.id;
      v_deleted := v_deleted + 1;
    exception when others then
      v_failed := v_failed + 1;
      raise warning 'whatsapp_purge_failed %', sqlstate;
    end;
  end loop;

  if v_deleted > 0 or v_failed > 0 then
    insert into public.whatsapp_purge_daily as d (day, identities, failed)
    values ((p_now at time zone 'Africa/Lagos')::date, v_deleted, v_failed)
    on conflict (day) do update set identities = d.identities + excluded.identities, failed = d.failed + excluded.failed;
  end if;

  -- The short copy of an old message, kept for a number with no account.
  update public.messages m set body_summary = null, updated_at = timezone('utc', now())
    from public.threads t, public.whatsapp_identities i
   where m.thread_id = t.id and t.whatsapp_identity_id = i.id and i.user_id is null
     and m.body_summary is not null and m.created_at < v_cutoff
     and not public.conversation_under_review(m.conversation_id);
  get diagnostics v_summaries = row_count;

  -- A given-up job keeps its whole payload, which for WhatsApp holds the number, name and text.
  update public.job_dead_letters set payload = '{"cleared": true}'::jsonb
   where created_at < p_now - make_interval(days => public.usage_setting('failed_job_days', 30)) and payload <> '{"cleared": true}'::jsonb;
  get diagnostics v_dead = row_count;

  return jsonb_build_object('deleted', v_deleted, 'failed', v_failed, 'summaries', v_summaries, 'dead_letters', v_dead);
end;
$function$;

CREATE OR REPLACE FUNCTION public.unlink_whatsapp_number(p_user_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_i public.whatsapp_identities;
  v_identities integer := 0;
  v_phones integer := 0;
begin
  for v_i in
    select * from public.whatsapp_identities i
     where i.user_id = p_user_id
        or i.phone_e164 in (select p.phone_e164 from public.verified_phones p where p.user_id = p_user_id and p.released_at is null)
     for update
  loop
    -- A STOP outlives the removal.
    if v_i.opted_out_at is not null then
      insert into public.whatsapp_optouts (phone_hash, opted_out_at) values (v_i.phone_hash, v_i.opted_out_at)
      on conflict (phone_hash) do nothing;
    end if;
    update public.whatsapp_outbox set status = 'skipped', error_code = 'number_removed', updated_at = timezone('utc', now())
     where identity_id = v_i.id and status = 'queued';
    update public.whatsapp_claim_tokens set used_at = timezone('utc', now()) where whatsapp_identity_id = v_i.id and used_at is null;
    delete from public.channel_bindings
     where channel = 'whatsapp' and thread_id in (select t.id from public.threads t where t.whatsapp_identity_id = v_i.id);
    delete from public.conversation_participants where whatsapp_identity_id = v_i.id and user_id is distinct from p_user_id;
    -- The account keeps its own place in its conversations, in the app.
    update public.conversation_participants set whatsapp_identity_id = null, channel_preference = 'in_app'
     where whatsapp_identity_id = v_i.id;
    update public.threads set status = 'closed', human_controlled = false, needs_reply = false
     where whatsapp_identity_id = v_i.id;
    delete from public.vendor_whatsapp_links where identity_id = v_i.id;
    update public.whatsapp_buyers set claimed_user_id = null, claimed_at = null, updated_at = timezone('utc', now())
     where whatsapp_identity_id = v_i.id;
    update public.whatsapp_identities
       set phone_e164 = '+999' || lpad(floor(random() * 1e12)::bigint::text, 12, '0'), phone_hash = 'removed:' || id::text,
           user_id = null, opted_in_at = null, wa_profile_name = null, identity_state = 'prospect',
           updated_at = timezone('utc', now())
     where id = v_i.id;
    v_identities := v_identities + 1;
  end loop;

  update public.verified_phones set released_at = timezone('utc', now()), release_reason = p_reason
   where user_id = p_user_id and released_at is null;
  get diagnostics v_phones = row_count;
  if v_identities = 0 and v_phones = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_number');
  end if;
  update public.profiles set phone_e164 = null, phone_verified_at = null where id = p_user_id;
  update public.phone_verification_codes set status = 'cancelled' where user_id = p_user_id and status = 'pending';
  update public.consents set granted = false where user_id = p_user_id and type = 'whatsapp_optin' and granted;
  update public.whatsapp_marketing_consents
     set opted_in = false, opted_out_at = timezone('utc', now()), phone_e164 = null, updated_at = timezone('utc', now())
   where user_id = p_user_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'system'), 'whatsapp_number_removed', 'profiles', p_user_id,
          jsonb_build_object('reason', p_reason, 'identities', v_identities));
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.complete_phone_verification_from_whatsapp(p_sender_phone text, p_code text, p_wamid text, p_identity_id uuid DEFAULT NULL::uuid, p_accept_sender_number boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_sender text := public.normalize_phone_e164(p_sender_phone);
  v_code_norm text := upper(btrim(coalesce(p_code, '')));
  v_hash text;
  v_row public.phone_verification_codes;
  v_target_phone text;
  v_recent_attempts integer;
  v_sender_taken boolean;
  v_identity_id uuid := p_identity_id;
  v_buyer_id uuid;
  v_merged_requests integer := 0;
  v_vp_id uuid;
  v_vendor_linked boolean := false;
  v_other record;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_sender is null then
    return jsonb_build_object('outcome', 'invalid_phone');
  end if;

  -- Idempotency by wamid.
  if p_wamid is not null and exists (
    select 1 from public.phone_verification_codes where consumed_wamid = p_wamid
  ) then
    return jsonb_build_object('outcome', 'already_processed');
  end if;

  -- Rate-limit attempts per sender phone: max 10/hour.
  select count(*)::integer into v_recent_attempts
  from public.phone_verify_attempts
  where sender_phone_e164 = v_sender
    and created_at >= timezone('utc', now()) - interval '1 hour';

  if v_recent_attempts >= 10 then
    return jsonb_build_object('outcome', 'rate_limited');
  end if;

  insert into public.phone_verify_attempts (sender_phone_e164) values (v_sender);

  -- Match code hash.
  v_hash := encode(extensions.digest(v_code_norm, 'sha256'), 'hex');
  select * into v_row
  from public.phone_verification_codes
  where code_hash = v_hash
    and status = 'pending'
  order by created_at desc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_row.expires_at < timezone('utc', now()) then
    update public.phone_verification_codes set status = 'expired' where id = v_row.id;
    return jsonb_build_object('outcome', 'expired');
  end if;

  if v_row.attempts >= 5 then
    update public.phone_verification_codes set status = 'expired' where id = v_row.id;
    return jsonb_build_object('outcome', 'too_many_attempts');
  end if;

  update public.phone_verification_codes
     set attempts = attempts + 1
   where id = v_row.id;

  -- Compare sender WhatsApp number against claimed phone.
  if v_sender <> v_row.phone_e164 and not p_accept_sender_number then
    v_sender_taken := exists (
      select 1 from public.verified_phones
      where phone_e164 = v_sender
        and released_at is null
        and user_id <> v_row.user_id
    );
    update public.phone_verification_codes
       set mismatch_sender_phone = v_sender
     where id = v_row.id;
    return jsonb_build_object(
      'outcome', 'number_mismatch',
      'sender_available', not v_sender_taken
    );
  end if;

  v_target_phone := case when p_accept_sender_number then v_sender else v_row.phone_e164 end;

  -- Final one-number-one-account gate check.
  if exists (
    select 1 from public.verified_phones
    where phone_e164 = v_target_phone
      and released_at is null
      and user_id <> v_row.user_id
  ) then
    update public.phone_verification_codes set status = 'cancelled' where id = v_row.id;
    return jsonb_build_object('outcome', 'already_verified_elsewhere');
  end if;

  -- If this user already has a different active verified number (Change Number flow), release old now.
  update public.verified_phones
     set released_at = timezone('utc', now()),
         release_reason = 'changed_number'
   where user_id = v_row.user_id
     and released_at is null
     and phone_e164 <> v_target_phone;

  -- Record verified phone (or confirm if same number).
  insert into public.verified_phones (phone_e164, user_id, verified_at, method, last_confirmed_at)
  values (v_target_phone, v_row.user_id, timezone('utc', now()), 'whatsapp_code', timezone('utc', now()))
  on conflict (phone_e164) where released_at is null do update
    set last_confirmed_at = timezone('utc', now());

  -- Clear any OTHER account that typed the same unverified number, and notify them.
  for v_other in
    select id from public.profiles
    where phone_e164 = v_target_phone
      and phone_verified_at is null
      and id <> v_row.user_id
  loop
    update public.profiles
       set phone_e164 = null
     where id = v_other.id;

    if to_regclass('public.notifications') is not null then
      insert into public.notifications (user_id, event_type, title, body, url)
      values (
        v_other.id::text,
        'phone_released',
        'Your unverified WhatsApp number was cleared',
        'That number was verified on another AskAlert account. Add your own WhatsApp number in Account settings.',
        '/app/account/'
      );
    end if;
  end loop;

  -- Update winning user's profile.
  update public.profiles
     set phone_e164 = v_target_phone,
         phone_verified_at = timezone('utc', now())
   where id = v_row.user_id;

  -- Mark verification code used.
  update public.phone_verification_codes
     set status = 'used',
         consumed_wamid = p_wamid,
         phone_e164 = v_target_phone
   where id = v_row.id;

  -- Link whatsapp_identities and merge any WhatsApp-only buyer record + requests.
  if v_identity_id is null then
    select id into v_identity_id
    from public.whatsapp_identities
    where phone_e164 = v_target_phone
    limit 1;
  end if;

  if v_identity_id is not null then
    declare
      v_link jsonb := public.link_whatsapp_identity_to_user(v_identity_id, v_row.user_id);
    begin
      v_merged_requests := coalesce((v_link->>'merged_requests')::integer, 0);
      v_vendor_linked := coalesce((v_link->>'vendor_linked')::boolean, false);
    end;
  end if;

  -- Record WhatsApp opt-in consent.
  insert into public.consents (user_id, type, version, granted, granted_at, source)
  values (v_row.user_id, 'whatsapp_optin', 'wa_optin_v1', true, timezone('utc', now()), 'whatsapp_verify')
  on conflict (user_id, type, version) do update
    set granted = true,
        granted_at = excluded.granted_at;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    'system',
    'phone_verified_whatsapp',
    'verified_phones',
    v_row.user_id,
    jsonb_build_object(
      'method', 'whatsapp_code',
      'merged_requests', v_merged_requests,
      'vendor_linked', v_vendor_linked
    )
  );

  return jsonb_build_object(
    'outcome', 'verified',
    'user_id', v_row.user_id,
    'merged_requests', v_merged_requests,
    'vendor_linked', v_vendor_linked
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.require_number_change_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if exists (select 1 from public.profiles p where p.id = new.user_id and p.phone_verified_at is not null and p.phone_e164 <> new.phone_e164)
     and not exists (select 1 from public.number_change_grants g where g.user_id = new.user_id and g.expires_at > timezone('utc', now())) then
    raise exception 'fresh_check_needed' using errcode = 'P0001';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_phone_verification(p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_phone text := public.normalize_phone_e164(p_phone);
  v_hour_count integer;
  v_day_count integer;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_suffix text := '';
  v_code text;
  v_hash text;
  v_expires timestamptz := timezone('utc', now()) + interval '5 minutes';
  v_id uuid;
  v_i integer;
  v_current_verified timestamptz;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if v_phone is null then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;

  -- Gate: already verified by another account?
  if exists (
    select 1 from public.verified_phones
    where phone_e164 = v_phone
      and released_at is null
      and user_id <> v_uid
  ) then
    raise exception 'phone_already_verified' using errcode = '23505';
  end if;

  -- Rate limit: max 5 per hour, 10 per day per user.
  select
    count(*) filter (where created_at >= timezone('utc', now()) - interval '1 hour')::integer,
    count(*) filter (where created_at >= timezone('utc', now()) - interval '24 hours')::integer
  into v_hour_count, v_day_count
  from public.phone_verification_codes
  where user_id = v_uid;

  if v_hour_count >= public.usage_setting('phone_codes_per_hour', 5) or v_day_count >= public.usage_setting('phone_codes_per_day', 10) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  -- Cancel previous pending codes for this user.
  update public.phone_verification_codes
     set status = 'cancelled'
   where user_id = v_uid
     and status = 'pending';

  -- Generate AA-XXXXXX (6 random chars from unambiguous 32-char alphabet).
  v_bytes := extensions.gen_random_bytes(6);
  for v_i in 0..5 loop
    v_suffix := v_suffix || substr(v_alphabet, (get_byte(v_bytes, v_i) % 32) + 1, 1);
  end loop;
  v_code := 'AA-' || v_suffix;
  v_hash := encode(extensions.digest(v_code, 'sha256'), 'hex');

  insert into public.phone_verification_codes (
    user_id, phone_e164, code_hash, expires_at, status
  )
  values (
    v_uid, v_phone, v_hash, v_expires, 'pending'
  )
  returning id into v_id;

  -- If the user has not verified a number yet, store the unverified phone on profiles.
  -- If changing an already-verified number, keep the old verified number until the new one passes.
  select phone_verified_at into v_current_verified
  from public.profiles where id = v_uid;

  if v_current_verified is null then
    update public.profiles
       set phone_e164 = v_phone
     where id = v_uid;
  end if;

  return jsonb_build_object(
    'id', v_id,
    'code', v_code,
    'phone_e164', v_phone,
    'expires_at', v_expires
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.wa_login_owner(p_phone text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id from public.profiles p where p.phone_e164 = p_phone and p.phone_verified_at is not null limit 1;
$function$;

CREATE OR REPLACE FUNCTION public.account_password_context(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return (select jsonb_build_object('id', u.id, 'email', u.email, 'phone', coalesce(
            (select p.phone_e164 from public.verified_phones p where p.user_id = u.id and p.released_at is null limit 1),
            (select p.phone_e164 from public.profiles p where p.id = u.id)))
            from auth.users u where u.id = p_user_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.phone_verification_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_pending public.phone_verification_codes;
  v_has_pending boolean := false;
  v_alerts_paused boolean := null;
  v_vendor_linked boolean := false;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  -- Expire any timed-out pending codes for this user.
  update public.phone_verification_codes
     set status = 'expired'
   where user_id = v_uid
     and status = 'pending'
     and expires_at < timezone('utc', now());

  select * into v_profile from public.profiles where id = v_uid;

  select * into v_pending
  from public.phone_verification_codes
  where user_id = v_uid
  order by created_at desc
  limit 1;
  v_has_pending := found;

  select l.alerts_paused, true into v_alerts_paused, v_vendor_linked
  from public.vendor_profiles vp
  join public.vendor_whatsapp_links l on l.vendor_profile_id = vp.id
  where vp.user_id = v_uid
  limit 1;

  return jsonb_build_object(
    'phone_e164', v_profile.phone_e164,
    'verified', v_profile.phone_verified_at is not null,
    'verified_at', v_profile.phone_verified_at,
    'vendor_linked', coalesce(v_vendor_linked, false),
    'vendor_alerts_paused', coalesce(v_alerts_paused, false),
    'latest', case
      when v_has_pending then jsonb_build_object(
        'id', v_pending.id,
        'phone_e164', v_pending.phone_e164,
        'status', v_pending.status,
        'expires_at', v_pending.expires_at,
        'attempts', v_pending.attempts,
        'mismatch_sender_phone', v_pending.mismatch_sender_phone
      )
      else null
    end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.inspect_whatsapp_claim_token(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_hash text;
  v_row record;
  v_taken_by uuid;
  v_draft_json jsonb := null;
  v_masked text;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return jsonb_build_object('valid', false, 'status', 'not_found');
  end if;

  v_hash := encode(extensions.digest(trim(p_token), 'sha256'), 'hex');

  select *
    into v_row
    from public.whatsapp_claim_tokens
   where token_hash = v_hash;

  if not found then
    return jsonb_build_object('valid', false, 'status', 'not_found');
  end if;

  if v_row.used_at is not null then
    return jsonb_build_object('valid', false, 'status', 'used', 'purpose', v_row.purpose);
  end if;

  if v_row.expires_at <= timezone('utc', now()) then
    return jsonb_build_object('valid', false, 'status', 'expired', 'purpose', v_row.purpose);
  end if;

  select user_id
    into v_taken_by
    from public.verified_phones
   where phone_e164 = v_row.phone_e164
     and released_at is null
   limit 1;

  if v_taken_by is not null and (auth.uid() is null or v_taken_by <> auth.uid()) then
    return jsonb_build_object('valid', false, 'status', 'phone_taken', 'purpose', v_row.purpose);
  end if;

  v_masked := left(v_row.phone_e164, 6) || ' ••• ' || right(v_row.phone_e164, 4);

  if v_row.vendor_draft_id is not null then
    select jsonb_build_object(
      'category_slug', category_slug,
      'state_slug', state_slug,
      'area_slug', area_slug,
      'business_name', business_name
    )
      into v_draft_json
      from public.vendor_intake_drafts
     where id = v_row.vendor_draft_id;
  end if;

  return jsonb_build_object(
    'valid', true,
    'status', 'valid',
    'purpose', v_row.purpose,
    'masked_phone', v_masked,
    'expires_at', v_row.expires_at,
    'vendor_draft', v_draft_json
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.redeem_whatsapp_claim_token(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_row record;
  v_taken_by uuid;
  v_other record;
  v_merged_requests integer := 0;
  v_draft_json jsonb := null;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  if p_token is null or length(trim(p_token)) < 16 then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  v_hash := encode(extensions.digest(trim(p_token), 'sha256'), 'hex');

  select *
    into v_row
    from public.whatsapp_claim_tokens
   where token_hash = v_hash
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if v_row.used_at is not null then
    return jsonb_build_object('ok', false, 'error', 'used');
  end if;

  if v_row.expires_at <= timezone('utc', now()) then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;

  -- Enforce Prompt 77 one-number-one-account gate.
  select user_id
    into v_taken_by
    from public.verified_phones
   where phone_e164 = v_row.phone_e164
     and released_at is null
   limit 1;

  if v_taken_by is not null and v_taken_by <> v_uid then
    return jsonb_build_object('ok', false, 'error', 'already_verified_elsewhere');
  end if;

  -- Release any previous active verified number on this user if switching.
  update public.verified_phones
     set released_at = timezone('utc', now()),
         release_reason = 'replaced_by_claim_link'
   where user_id = v_uid
     and phone_e164 <> v_row.phone_e164
     and released_at is null;

  -- Record verified phone (or refresh if already active for this user).
  if v_taken_by is null then
    insert into public.verified_phones (phone_e164, user_id, method)
    values (v_row.phone_e164, v_uid, 'whatsapp_signup');
  else
    update public.verified_phones
       set last_confirmed_at = timezone('utc', now())
     where user_id = v_uid
       and phone_e164 = v_row.phone_e164
       and released_at is null;
  end if;

  -- Clear any unverified copies of this phone on other accounts and notify them.
  for v_other in
    select id
      from public.profiles
     where phone_e164 = v_row.phone_e164
       and phone_verified_at is null
       and id <> v_uid
  loop
    update public.profiles
       set phone_e164 = null
     where id = v_other.id;

    if to_regclass('public.notifications') is not null then
      insert into public.notifications (user_id, event_type, title, body, url)
      values (
        v_other.id::text,
        'phone_released',
        'Your unverified WhatsApp number was cleared',
        'That number was verified on another AskAlert account. Add your own WhatsApp number in Account settings.',
        '/app/account/'
      );
    end if;
  end loop;

  -- Update caller's profile.
  update public.profiles
     set phone_e164 = v_row.phone_e164,
         phone_verified_at = timezone('utc', now())
   where id = v_uid;

  -- Identity, buyer, consents, conversations, requests and vendor profile: the same steps as the code path.
  v_merged_requests := coalesce((public.link_whatsapp_identity_to_user(v_row.whatsapp_identity_id, v_uid)->>'merged_requests')::integer, 0);

  -- Mark token consumed.
  update public.whatsapp_claim_tokens
     set used_at = timezone('utc', now()),
         used_by_user_id = v_uid
   where id = v_row.id;

  -- Claim vendor intake draft if present.
  if v_row.vendor_draft_id is not null then
    update public.vendor_intake_drafts
       set claimed_by_user_id = v_uid
     where id = v_row.vendor_draft_id
     returning jsonb_build_object(
       'category_slug', category_slug,
       'state_slug', state_slug,
       'area_slug', area_slug,
       'business_name', business_name
     )
       into v_draft_json;
  end if;

  return jsonb_build_object(
    'ok', true,
    'purpose', v_row.purpose,
    'phone_e164', v_row.phone_e164,
    'merged_requests', v_merged_requests,
    'vendor_draft', v_draft_json
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_release_verified_phone(p_user_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_active public.verified_phones;
  v_vp_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_active
  from public.verified_phones
  where user_id = p_user_id
    and released_at is null
  for update;

  if not found then
    raise exception 'no_active_verified_phone' using errcode = 'P0002';
  end if;

  update public.verified_phones
     set released_at = timezone('utc', now()),
         released_by = auth.uid(),
         release_reason = v_reason
   where id = v_active.id;

  update public.profiles
     set phone_e164 = null,
         phone_verified_at = null
   where id = p_user_id;

  update public.whatsapp_identities
     set user_id = null
   where user_id = p_user_id
     and phone_e164 = v_active.phone_e164;

  select id into v_vp_id from public.vendor_profiles where user_id = p_user_id limit 1;
  if v_vp_id is not null then
    delete from public.vendor_whatsapp_links where vendor_profile_id = v_vp_id;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'admin_release_verified_phone',
    'verified_phones',
    v_active.id,
    jsonb_build_object(
      'user_id', p_user_id,
      'last4', right(v_active.phone_e164, 4),
      'reason', v_reason
    )
  );

  return jsonb_build_object('released', true, 'id', v_active.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_buyer_last4(p_request requests)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select nullif(right(regexp_replace(coalesce(p.phone_e164, wi.phone_e164, ''), '[^0-9]', '', 'g'), 4), '')
  from (select 1) as one
  left join public.profiles p on p.id = p_request.buyer_user_id
  left join public.whatsapp_buyers wb on wb.id = p_request.whatsapp_buyer_id
  left join public.whatsapp_identities wi
    on wi.id = coalesce(p_request.whatsapp_identity_id, wb.whatsapp_identity_id);
$function$;

CREATE OR REPLACE FUNCTION public.desk_poll_unrecorded(p_since_message_seq bigint DEFAULT 0, p_since_thread_seq bigint DEFAULT 0, p_thread_id uuid DEFAULT NULL::uuid, p_thread_list_limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_max_message_seq bigint;
  v_max_thread_seq bigint;
  v_threads jsonb;
  v_messages jsonb;
  v_counts jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select coalesce(max(seq), 0) into v_max_message_seq from public.messages;
  select coalesce(max(desk_seq), 0) into v_max_thread_seq
  from public.threads
  where channel = 'whatsapp';

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.sort_rank, t.waiting_ms desc), '[]'::jsonb)
  into v_threads
  from (
    select
      th.id,
      th.request_id,
      th.human_controlled,
      th.needs_reply,
      th.desk_status,
      th.desk_seq,
      th.last_inbound_at,
      th.updated_at,
      th.assigned_to,
      th.tags,
      th.party_role,
      right(regexp_replace(coalesce(wi.phone_e164, ''), '\D', '', 'g'), 4) as phone_last4,
      wi.wa_profile_name as profile_name,
      wi.last_inbound_at as identity_last_inbound_at,
      cs.state ->> 'step' as capture_step,
      left(coalesce(lm.body, ''), 120) as last_message_preview,
      lm.created_at as last_message_at,
      lm.direction as last_message_direction,
      coalesce(rd.last_read_seq, 0) as last_read_seq,
      (
        select count(*)::int
        from public.messages m2
        where m2.thread_id = th.id
          and m2.seq > coalesce(rd.last_read_seq, 0)
          and coalesce(m2.is_internal, false) = false
          and m2.direction = 'in'
      ) as unread_count,
      case
        when th.desk_status = 'needs_human' or (th.human_controlled and th.needs_reply) then 0
        when th.desk_status = 'human_active' then 1
        when th.desk_status = 'waiting_on_buyer' then 2
        when th.desk_status = 'bot_active' then 3
        else 4
      end as sort_rank,
      greatest(
        0,
        extract(epoch from (timezone('utc', now()) - coalesce(th.last_inbound_at, th.updated_at))) * 1000
      )::bigint as waiting_ms
    from public.threads th
    left join public.whatsapp_identities wi on wi.id = th.whatsapp_identity_id
    left join public.conversation_state cs on cs.thread_id = th.id
    left join public.admin_thread_reads rd
      on rd.thread_id = th.id and rd.admin_id = auth.uid()
    left join lateral (
      select m.body, m.created_at, m.direction
      from public.messages m
      where m.thread_id = th.id
        and coalesce(m.is_internal, false) = false
      order by m.seq desc
      limit 1
    ) lm on true
    where th.channel = 'whatsapp'
      and (
        p_since_thread_seq = 0
        or th.desk_seq > p_since_thread_seq
        or exists (
          select 1 from public.messages m
          where m.thread_id = th.id
            and m.seq > p_since_message_seq
        )
      )
    order by sort_rank, waiting_ms desc
    limit greatest(p_thread_list_limit, 1)
  ) t;

  if p_thread_id is not null then
    select coalesce(jsonb_agg(row_to_json(m)::jsonb order by m.seq asc), '[]'::jsonb)
    into v_messages
    from (
      select *
      from (
        select
          msg.id,
          msg.thread_id,
          msg.seq,
          msg.sender_role,
          msg.author_admin_id,
          msg.direction,
          msg.kind,
          msg.is_internal,
          left(coalesce(msg.body, ''), 4096) as body,
          msg.status,
          msg.fail_reason,
          msg.error_code,
          msg.retryable,
          msg.channel_message_id,
          msg.created_at
        from public.messages msg
        where msg.thread_id = p_thread_id
        order by msg.seq desc
        limit 200
      ) recent
      order by recent.seq asc
    ) m;
  else
    v_messages := '[]'::jsonb;
  end if;

  select jsonb_build_object(
    'needsHuman', count(*) filter (
      where desk_status = 'needs_human' or (human_controlled and needs_reply)
    ),
    'humanActive', count(*) filter (where human_controlled),
    'open', count(*) filter (where status = 'open'),
    'unassigned', count(*) filter (
      where assigned_to is null and desk_status is distinct from 'resolved'
    ),
    'vendor', count(*) filter (
      where party_role = 'vendor' or 'vendor' = any(tags)
    )
  )
  into v_counts
  from public.threads
  where channel = 'whatsapp';

  return jsonb_build_object(
    'ok', true,
    'cursor', greatest(v_max_message_seq, p_since_message_seq),
    'messageCursor', greatest(v_max_message_seq, p_since_message_seq),
    'threadCursor', greatest(v_max_thread_seq, p_since_thread_seq),
    'threads', v_threads,
    'messages', v_messages,
    'counts', v_counts
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.desk_pending_escalation_emails()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rows jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'not_authorised';
  end if;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
  into v_rows
  from (
    select
      e.id,
      e.thread_id as "threadId",
      e.to_email as "toEmail",
      e.subject,
      e.body,
      right(regexp_replace(coalesce(wi.phone_e164, ''), '\D', '', 'g'), 4) as "phoneLast4",
      coalesce(nullif(trim(wi.wa_profile_name), ''), 'Buyer') as "profileName",
      coalesce(th.request_id::text, '') as "requestId",
      coalesce(th.desk_status, '') as "deskStatus",
      (
        select left(public.desk_mask_text(coalesce(m.body, '')), 80)
        from public.messages m
        where m.thread_id = e.thread_id
          and coalesce(m.is_internal, false) = false
          and m.direction = 'in'
        order by m.seq desc
        limit 1
      ) as "lastInboundPreview"
    from public.desk_escalation_emails e
    left join public.threads th on th.id = e.thread_id
    left join public.whatsapp_identities wi on wi.id = th.whatsapp_identity_id
    where e.status = 'queued'
    order by e.created_at asc
    limit 10
  ) x;

  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.desk_notify_human_action()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_last4 text;
  v_who text;
  v_minute text;
begin
  if new.action is distinct from 'human_requested' or new.thread_id is null then
    return new;
  end if;

  v_minute := to_char(timezone('utc', now()), 'YYYYMMDDHH24MI');

  begin
    select right(regexp_replace(coalesce(i.phone_e164, ''), '\D', '', 'g'), 4)
    into v_last4
    from public.threads t
    left join public.whatsapp_identities i on i.id = t.whatsapp_identity_id
    where t.id = new.thread_id;

    if char_length(coalesce(v_last4, '')) = 4 then
      v_who := 'Buyer ····' || v_last4;
    else
      v_who := 'A buyer';
    end if;

    perform public.notify_admins(
      p_type => 'human_requested',
      p_title => v_who || ' asked for a person',
      p_body => 'Open the Live WhatsApp desk to reply.',
      p_entity_type => 'thread',
      p_entity_id => new.thread_id::text,
      p_deep_link => '/whatsapp?thread=' || new.thread_id::text,
      p_dedupe_key => 'human_requested:' || new.thread_id::text || ':' || v_minute,
      p_audience => 'all',
      p_severity => 'warn'
    );
  exception
    when others then
      perform public.ops_alert('desk_notify_human_action', sqlstate);
  end;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.desk_notify_thread_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_last4 text;
  v_who text;
  v_minute text;
begin
  if new.channel is distinct from 'whatsapp' then
    return new;
  end if;

  v_minute := to_char(timezone('utc', now()), 'YYYYMMDDHH24MI');

  if tg_op = 'INSERT' then
    begin
      perform public.notify_admins(
        p_type => 'new_thread',
        p_title => 'New WhatsApp chat',
        p_body => 'A new WhatsApp conversation started.',
        p_entity_type => 'thread',
        p_entity_id => new.id::text,
        p_deep_link => '/whatsapp?thread=' || new.id::text,
        p_dedupe_key => 'new_thread:' || new.id::text,
        p_audience => 'all'
      );
    exception
      when others then
        perform public.ops_alert('desk_notify_thread_change', sqlstate);
    end;
    return new;
  end if;

  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then
    begin
      perform public.notify_admins(
        p_type => 'assigned_to_you',
        p_title => 'A WhatsApp chat was assigned to you',
        p_body => 'Open the thread to reply.',
        p_entity_type => 'thread',
        p_entity_id => new.id::text,
        p_deep_link => '/whatsapp?thread=' || new.id::text,
        p_dedupe_key => 'assigned:' || new.id::text || ':' || new.assigned_to::text || ':' || v_minute,
        p_audience => 'admin',
        p_audience_admin_id => new.assigned_to,
        p_severity => 'info'
      );
    exception
      when others then
        perform public.ops_alert('desk_notify_thread_change', sqlstate);
    end;
  end if;

  if coalesce(old.human_controlled, false) = false
     and new.desk_status = 'needs_human'
     and old.desk_status is distinct from 'needs_human' then
    begin
      select right(regexp_replace(coalesce(i.phone_e164, ''), '\D', '', 'g'), 4)
      into v_last4
      from public.whatsapp_identities i
      where i.id = new.whatsapp_identity_id;
      if char_length(coalesce(v_last4, '')) = 4 then
        v_who := 'Buyer ····' || v_last4;
      else
        v_who := 'A buyer';
      end if;
      perform public.notify_admins(
        p_type => 'human_requested',
        p_title => v_who || ' asked for a person',
        p_body => 'Open the Live WhatsApp desk to reply.',
        p_entity_type => 'thread',
        p_entity_id => new.id::text,
        p_deep_link => '/whatsapp?thread=' || new.id::text,
        p_dedupe_key => 'human_requested:' || new.id::text || ':' || v_minute,
        p_audience => 'all',
        p_severity => 'warn'
      );
    exception
      when others then
        perform public.ops_alert('desk_notify_thread_change', sqlstate);
    end;
  end if;

  if coalesce(old.human_controlled, false) = true
     and coalesce(new.human_controlled, false) = false then
    begin
      perform public.notify_admins(
        p_type => 'handback',
        p_title => 'A chat was handed back to the bot',
        p_body => 'The bot will take the next message on this thread.',
        p_entity_type => 'thread',
        p_entity_id => new.id::text,
        p_deep_link => '/whatsapp?thread=' || new.id::text,
        p_dedupe_key => 'handback:' || new.id::text || ':' || v_minute,
        p_audience => 'all'
      );
    exception
      when others then
        perform public.ops_alert('desk_notify_thread_change', sqlstate);
    end;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_user_phone_unrecorded(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_active public.verified_phones;
  v_has_active boolean := false;
  v_history jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select * into v_active
  from public.verified_phones
  where user_id = p_user_id and released_at is null
  limit 1;
  v_has_active := found;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', vp.id,
        'last4', right(vp.phone_e164, 4),
        'method', vp.method,
        'verified_at', vp.verified_at,
        'last_confirmed_at', vp.last_confirmed_at,
        'released_at', vp.released_at,
        'release_reason', vp.release_reason
      )
      order by vp.verified_at desc
    ),
    '[]'::jsonb
  ) into v_history
  from public.verified_phones vp
  where vp.user_id = p_user_id;

  return jsonb_build_object(
    'active', case
      when v_has_active then jsonb_build_object(
        'id', v_active.id,
        'last4', right(v_active.phone_e164, 4),
        'method', v_active.method,
        'verified_at', v_active.verified_at,
        'last_confirmed_at', v_active.last_confirmed_at
      )
      else null
    end,
    'history', v_history
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_unlink_test_number(p_account_id uuid, p_last4 text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then
    return jsonb_build_object('ok', false, 'reason', 'reason_needed');
  end if;
  if not exists (select 1 from public.verified_phones p where p.user_id = p_account_id and p.released_at is null
                  and right(p.phone_e164, 4) = btrim(coalesce(p_last4, ''))) then
    return jsonb_build_object('ok', false, 'reason', 'no_match');
  end if;
  if exists (select 1 from public.payments where buyer_user_id = p_account_id)
     or exists (select 1 from public.bookings b where p_account_id in (b.buyer_user_id, b.vendor_user_id))
     or exists (select 1 from public.inspection_bookings b where b.buyer_user_id = p_account_id
                 or b.vendor_profile_id in (select v.id from public.vendor_profiles v where v.user_id = p_account_id)) then
    return jsonb_build_object('ok', false, 'reason', 'has_money_or_bookings');
  end if;
  return public.unlink_whatsapp_number(p_account_id, left('test_number: ' || btrim(p_reason), 200));
end;
$function$;

CREATE OR REPLACE FUNCTION public.mask_contact_text(p_text text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare
  t text := p_text;
  d constant text := '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)';
begin
  if t is null or t = '' then
    return t;
  end if;
  t := public.redact_contact_text(t);
  -- Nigerian mobile numbers with dots or other separators between the digits.
  t := regexp_replace(t, '(\+?234|\m0)[ .()*_-]{0,3}[789](?:[ .()*_-]{0,3}[0-9]){9}', '[number hidden]', 'g');
  -- Numbers spelled out as words, seven or more in a row.
  t := regexp_replace(t, '\m' || d || '(?:[ .,-]*' || d || '){6,}\M', '[number hidden]', 'gi');
  -- Links, except AskAlert's own.
  t := regexp_replace(t, '(?:https?://|www\.)(?!(?:www\.|admin\.)?askalert\.com)[^\s<>"'']+', '[link hidden]', 'gi');
  t := regexp_replace(t, '\m(?!askalert\.com)(?:wa\.me|t\.me|bit\.ly|instagram\.com|facebook\.com|tiktok\.com)/[^\s<>"'']*', '[link hidden]', 'gi');
  -- Social handles.
  t := regexp_replace(t, '(^|[\s(])@[A-Za-z0-9._]{2,}', '\1[hidden]', 'g');
  t := regexp_replace(t, '\m(?:call|dm|text|whatsapp|ping|reach)\s*me\M', '[hidden]', 'gi');
  return t;
end;
$function$;

revoke all on function public.whatsapp_identity_ensure(text, text, text, timestamptz, text), public.whatsapp_record_refused(text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_identity_ensure(text, text, text, timestamptz, text), public.whatsapp_record_refused(text, text) to service_role;
drop function public.wa_last4(text), public.wa_is_username(text);
drop index public.whatsapp_identities_bsuid_hash_uidx;
alter table public.whatsapp_identities drop constraint whatsapp_identities_known_by, drop column bsuid_hash, drop column bsuid_sealed, alter column phone_hash set not null;
comment on column public.whatsapp_optouts.phone_hash is null;
notify pgrst, 'reload schema';
