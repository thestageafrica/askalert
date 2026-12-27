-- Both ways of linking a WhatsApp number to an account do the same steps, in one function. A number that is
-- already verified on an account is linked when it first writes in. Staff are told about a possible duplicate.

create or replace function public.link_whatsapp_identity_to_user(p_identity_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_i public.whatsapp_identities;
  v_buyer_id uuid;
  v_vendor_id uuid;
  v_merged integer := 0;
begin
  if coalesce(auth.role(), '') = 'authenticated' and auth.uid() is distinct from p_user_id then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_i from public.whatsapp_identities where id = p_identity_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_identity');
  end if;
  -- Never on an unverified number.
  if not exists (select 1 from public.verified_phones p
                  where p.phone_e164 = v_i.phone_e164 and p.user_id = p_user_id and p.released_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'not_verified');
  end if;

  update public.whatsapp_identities
     set user_id = p_user_id, identity_state = 'linked',
         opted_in_at = coalesce(opted_in_at, timezone('utc', now())), updated_at = timezone('utc', now())
   where id = v_i.id;

  update public.whatsapp_buyers
     set claimed_user_id = p_user_id, claimed_at = coalesce(claimed_at, timezone('utc', now())),
         updated_at = timezone('utc', now())
   where whatsapp_identity_id = v_i.id
   returning id into v_buyer_id;

  insert into public.consents (user_id, type, version, granted, granted_at, source)
  select p_user_id, c.type, c.version, c.granted, c.granted_at, 'whatsapp_claim'
    from public.whatsapp_identity_consents c where c.identity_id = v_i.id
  on conflict (user_id, type, version) do nothing;

  update public.conversation_participants
     set user_id = p_user_id
   where whatsapp_identity_id = v_i.id and user_id is distinct from p_user_id;

  update public.profiles
     set phone_e164 = v_i.phone_e164, phone_verified_at = coalesce(phone_verified_at, timezone('utc', now()))
   where id = p_user_id and (phone_e164 is distinct from v_i.phone_e164 or phone_verified_at is null);

  -- Saved requests get their owner here; a waiting one starts in the same step (requests_activate_on_link).
  update public.requests
     set buyer_user_id = p_user_id
   where buyer_user_id is null
     and (whatsapp_identity_id = v_i.id or (v_buyer_id is not null and whatsapp_buyer_id = v_buyer_id));
  get diagnostics v_merged = row_count;

  select id into v_vendor_id from public.vendor_profiles where user_id = p_user_id limit 1;
  if v_vendor_id is not null then
    delete from public.vendor_whatsapp_links where identity_id = v_i.id and vendor_profile_id <> v_vendor_id;
    insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at)
    values (v_vendor_id, v_i.id, timezone('utc', now()))
    on conflict (vendor_profile_id) do update set identity_id = excluded.identity_id, verified_at = excluded.verified_at;
  end if;

  return jsonb_build_object('ok', true, 'merged_requests', v_merged, 'vendor_linked', v_vendor_id is not null);
end;
$$;

revoke all on function public.link_whatsapp_identity_to_user(uuid, uuid) from public, anon, authenticated;
grant execute on function public.link_whatsapp_identity_to_user(uuid, uuid) to service_role;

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

revoke all on function public.redeem_whatsapp_claim_token(text) from public, anon;
grant execute on function public.redeem_whatsapp_claim_token(text) to authenticated;
revoke all on function public.complete_phone_verification_from_whatsapp(text, text, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.complete_phone_verification_from_whatsapp(text, text, text, uuid, boolean) to service_role;

-- Nothing called it, and it linked on whatever number it was given.
drop function if exists public.claim_whatsapp_identity_for_user(uuid, text);

-- Requests of one buyer for the same service and area within a day, one from the app and one from WhatsApp.
-- Staff are shown them; nothing is merged.
create or replace function public.admin_request_duplicates(p_request_ids uuid[])
returns table (request_id uuid, other_id uuid, other_ref text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  return query
  select distinct on (r.id) r.id, o.id, o.request_ref
    from public.requests r
    join public.requests o
      on o.id <> r.id
     and o.buyer_user_id = r.buyer_user_id
     and o.area_slug = r.area_slug
     and (o.request_source = 'whatsapp') <> (r.request_source = 'whatsapp')
     and o.created_at between r.created_at - interval '24 hours' and r.created_at + interval '24 hours'
     and o.status::text <> 'cancelled'
   where r.id = any (p_request_ids)
     and r.status::text <> 'cancelled'
     and exists (select 1 from public.request_items a join public.request_items b on b.service_slug = a.service_slug
                  where a.request_id = r.id and b.request_id = o.id)
   order by r.id, o.created_at desc;
end;
$$;

revoke all on function public.admin_request_duplicates(uuid[]) from public, anon;
grant execute on function public.admin_request_duplicates(uuid[]) to authenticated;

-- Numbers verified before today that were never joined up.
select public.link_whatsapp_identity_to_user(i.id, p.user_id)
  from public.whatsapp_identities i
  join public.verified_phones p on p.phone_e164 = i.phone_e164 and p.released_at is null
 where i.user_id is null;
