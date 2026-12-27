-- Puts back the two separate linking paths. Numbers already linked stay linked.
drop function if exists public.admin_request_duplicates(uuid[]);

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

  -- Link whatsapp_identities and mark state = linked.
  update public.whatsapp_identities
     set user_id = v_uid,
         identity_state = 'linked'
   where id = v_row.whatsapp_identity_id;

  -- Merge WhatsApp-only buyer requests without duplicates.
  if to_regclass('public.requests') is not null then
    update public.requests
       set buyer_user_id = v_uid
     where whatsapp_identity_id = v_row.whatsapp_identity_id
       and buyer_user_id is null;
    get diagnostics v_merged_requests = row_count;
  end if;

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
$function$
;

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
    update public.whatsapp_identities
       set user_id = v_row.user_id,
           opted_in_at = coalesce(opted_in_at, timezone('utc', now()))
     where id = v_identity_id;

    select id into v_buyer_id
    from public.whatsapp_buyers
    where whatsapp_identity_id = v_identity_id
    limit 1;

    if v_buyer_id is not null then
      update public.whatsapp_buyers
         set claimed_user_id = v_row.user_id,
             claimed_at = coalesce(claimed_at, timezone('utc', now()))
       where id = v_buyer_id;
    end if;

    update public.requests
       set buyer_user_id = v_row.user_id
     where buyer_user_id is null
       and (
         whatsapp_identity_id = v_identity_id
         or (v_buyer_id is not null and whatsapp_buyer_id = v_buyer_id)
       );
    get diagnostics v_merged_requests = row_count;

    -- Auto-link vendor_whatsapp_links if user has a vendor profile (no second code needed).
    select id into v_vp_id from public.vendor_profiles where user_id = v_row.user_id limit 1;
    if v_vp_id is not null then
      insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at)
      values (v_vp_id, v_identity_id, timezone('utc', now()))
      on conflict (vendor_profile_id) do update
        set identity_id = excluded.identity_id,
            verified_at = excluded.verified_at;
      v_vendor_linked := true;
    end if;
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
$function$
;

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

  return jsonb_build_object('identity', to_jsonb(v_row), 'created', v_created);
end;
$$;

drop function if exists public.link_whatsapp_identity_to_user(uuid, uuid);

create or replace function public.claim_whatsapp_identity_for_user(
  p_user_id uuid,
  p_phone_e164 text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity_id uuid;
  v_buyer_id uuid;
begin
  if p_phone_e164 is null or p_phone_e164 !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'invalid_phone_e164';
  end if;

  update public.whatsapp_identities wi
  set
    user_id = p_user_id,
    updated_at = timezone('utc', now())
  where wi.phone_e164 = p_phone_e164
    and (wi.user_id is null or wi.user_id = p_user_id)
  returning wi.id into v_identity_id;

  if v_identity_id is null then
    return null;
  end if;

  update public.whatsapp_buyers
  set
    claimed_user_id = p_user_id,
    claimed_at = timezone('utc', now()),
    updated_at = timezone('utc', now())
  where whatsapp_identity_id = v_identity_id
    and (claimed_user_id is null or claimed_user_id = p_user_id)
  returning id into v_buyer_id;

  update public.requests
     set buyer_user_id = p_user_id
   where buyer_user_id is null
     and (
       whatsapp_identity_id = v_identity_id
       or (v_buyer_id is not null and whatsapp_buyer_id = v_buyer_id)
     );

  -- Keep hub participants readable after claim.
  update public.conversation_participants cp
     set user_id = p_user_id
    where cp.whatsapp_identity_id = v_identity_id
      and cp.user_id is distinct from p_user_id;

  update public.profiles
  set
    phone_e164 = coalesce(phone_e164, p_phone_e164),
    phone_verified_at = coalesce(phone_verified_at, timezone('utc', now())),
    updated_at = timezone('utc', now())
  where id = p_user_id;

  insert into public.consents (user_id, type, version, granted, granted_at, source)
  select
    p_user_id,
    c.type,
    c.version,
    c.granted,
    c.granted_at,
    'whatsapp_claim'
  from public.whatsapp_identity_consents c
  where c.identity_id = v_identity_id
  on conflict (user_id, type, version) do nothing;

  return v_identity_id;
end;
$$;

revoke all on function public.claim_whatsapp_identity_for_user(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_whatsapp_identity_for_user(uuid, text) to service_role;
