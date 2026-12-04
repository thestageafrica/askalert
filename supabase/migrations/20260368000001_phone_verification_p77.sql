-- Prompt 77: WhatsApp number activation and one-number-one-account gate.
--
-- Rules:
-- 1. One active verified WhatsApp number belongs to exactly one account (buyer & vendor share it).
-- 2. A number is activated only after proof of possession (sending a one-time code from WhatsApp).
-- 3. Unverified numbers never block anyone. If two accounts type the same unverified number, the
--    first to verify it wins and the other copy is cleared with an in-app notification.
-- 4. STOP sets opted_out_at on whatsapp_identities and never unverifies verified_phones.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. Replace unverified phone uniqueness on profiles with verified-only uniqueness
-- ---------------------------------------------------------------------------
drop index if exists public.profiles_phone_e164_unique;

create unique index if not exists profiles_verified_phone_e164_unique
  on public.profiles (phone_e164)
  where phone_e164 is not null
    and phone_verified_at is not null
    and deleted_at is null;

-- ---------------------------------------------------------------------------
-- 2. verified_phones (active + released history)
-- ---------------------------------------------------------------------------
create table if not exists public.verified_phones (
  id uuid primary key default gen_random_uuid(),
  phone_e164 text not null
    check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  user_id uuid not null references public.profiles (id) on delete cascade,
  verified_at timestamptz not null default timezone('utc', now()),
  method text not null default 'whatsapp_code'
    check (method in ('whatsapp_code', 'whatsapp_signup', 'admin_override')),
  last_confirmed_at timestamptz not null default timezone('utc', now()),
  released_at timestamptz,
  released_by uuid references public.profiles (id) on delete set null,
  release_reason text
);

-- At most one active verified owner per WhatsApp number.
create unique index if not exists verified_phones_active_phone_uidx
  on public.verified_phones (phone_e164)
  where released_at is null;

-- At most one active verified number per user account.
create unique index if not exists verified_phones_active_user_uidx
  on public.verified_phones (user_id)
  where released_at is null;

create index if not exists verified_phones_user_idx
  on public.verified_phones (user_id, verified_at desc);

alter table public.verified_phones enable row level security;

drop policy if exists verified_phones_owner_select on public.verified_phones;
create policy verified_phones_owner_select on public.verified_phones
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists verified_phones_service_all on public.verified_phones;
create policy verified_phones_service_all on public.verified_phones
  for all to service_role
  using (true)
  with check (true);

grant select on public.verified_phones to authenticated;
grant select, insert, update, delete on public.verified_phones to service_role;

-- Backfill any already-verified profiles into verified_phones.
insert into public.verified_phones (phone_e164, user_id, verified_at, method, last_confirmed_at)
select p.phone_e164, p.id, p.phone_verified_at, 'whatsapp_code', p.phone_verified_at
from public.profiles p
where p.phone_e164 is not null
  and p.phone_verified_at is not null
  and p.deleted_at is null
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 3. phone_verification_codes (hashed one-time codes, 5-minute TTL)
-- ---------------------------------------------------------------------------
create table if not exists public.phone_verification_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  phone_e164 text not null
    check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  status text not null default 'pending'
    check (status in ('pending', 'used', 'expired', 'cancelled')),
  consumed_wamid text,
  mismatch_sender_phone text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists phone_verification_codes_user_idx
  on public.phone_verification_codes (user_id, created_at desc);

create index if not exists phone_verification_codes_pending_hash_idx
  on public.phone_verification_codes (code_hash)
  where status = 'pending';

create unique index if not exists phone_verification_codes_wamid_uidx
  on public.phone_verification_codes (consumed_wamid)
  where consumed_wamid is not null;

alter table public.phone_verification_codes enable row level security;

drop policy if exists phone_verification_codes_owner_select on public.phone_verification_codes;
create policy phone_verification_codes_owner_select on public.phone_verification_codes
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists phone_verification_codes_service_all on public.phone_verification_codes;
create policy phone_verification_codes_service_all on public.phone_verification_codes
  for all to service_role
  using (true)
  with check (true);

grant select on public.phone_verification_codes to authenticated;
grant select, insert, update, delete on public.phone_verification_codes to service_role;

-- ---------------------------------------------------------------------------
-- 4. Rate-limit helper tables (phone lookup enumeration + WhatsApp verify attempts)
-- ---------------------------------------------------------------------------
create table if not exists public.phone_lookup_events (
  id bigint generated always as identity primary key,
  caller_key text not null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists phone_lookup_events_caller_created_idx
  on public.phone_lookup_events (caller_key, created_at desc);

alter table public.phone_lookup_events enable row level security;
grant all on public.phone_lookup_events to service_role;

create table if not exists public.phone_verify_attempts (
  id bigint generated always as identity primary key,
  sender_phone_e164 text not null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists phone_verify_attempts_sender_created_idx
  on public.phone_verify_attempts (sender_phone_e164, created_at desc);

alter table public.phone_verify_attempts enable row level security;
grant all on public.phone_verify_attempts to service_role;

-- ---------------------------------------------------------------------------
-- 5. Phone normalisation helper (Nigerian local + international E.164)
-- ---------------------------------------------------------------------------
create or replace function public.normalize_phone_e164(p_raw text)
returns text
language plpgsql
immutable
as $$
declare
  v_clean text;
begin
  if p_raw is null then
    return null;
  end if;
  -- Strip spaces, dashes, parentheses, dots
  v_clean := regexp_replace(btrim(p_raw), '[\s\-\(\)\.]', '', 'g');
  if v_clean = '' then
    return null;
  end if;

  -- Nigerian local: 0[789][01]\d{8} (11 digits) -> +234...
  if v_clean ~ '^0[789][01][0-9]{8}$' then
    v_clean := '+234' || substring(v_clean from 2);
  -- Nigerian without leading +: 234[789][01]\d{8}
  elsif v_clean ~ '^234[789][01][0-9]{8}$' then
    v_clean := '+' || v_clean;
  -- International 00 prefix
  elsif v_clean ~ '^00[1-9][0-9]{7,14}$' then
    v_clean := '+' || substring(v_clean from 3);
  end if;

  if v_clean ~ '^\+[1-9][0-9]{7,14}$' then
    return v_clean;
  end if;
  return null;
end;
$$;

grant execute on function public.normalize_phone_e164(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Update is_phone_taken: checks active verified_phones only + rate limits lookups
-- ---------------------------------------------------------------------------
create or replace function public.is_phone_taken(
  p_phone text,
  p_except_user_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phone text := public.normalize_phone_e164(p_phone);
  v_caller text := coalesce(auth.uid()::text, 'anon');
  v_recent integer := 0;
begin
  if v_phone is null then
    return false;
  end if;

  -- Rate-limit enumeration: 20 lookups per hour per authenticated user (or 60/hr shared anon bucket).
  select count(*)::integer into v_recent
  from public.phone_lookup_events
  where caller_key = v_caller
    and created_at >= timezone('utc', now()) - interval '1 hour';

  if (v_caller <> 'anon' and v_recent >= 20) or (v_caller = 'anon' and v_recent >= 60) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.phone_lookup_events (caller_key) values (v_caller);

  return exists (
    select 1
    from public.verified_phones vp
    where vp.phone_e164 = v_phone
      and vp.released_at is null
      and (p_except_user_id is null or vp.user_id <> p_except_user_id)
  );
end;
$$;

revoke all on function public.is_phone_taken(text, uuid) from public;
grant execute on function public.is_phone_taken(text, uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Authenticated RPCs: request_phone_verification, phone_verification_status,
--    cancel_phone_verification, set_vendor_whatsapp_alerts
-- ---------------------------------------------------------------------------
create or replace function public.request_phone_verification(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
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

  if v_hour_count >= 5 or v_day_count >= 10 then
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
$$;

revoke all on function public.request_phone_verification(text) from public, anon;
grant execute on function public.request_phone_verification(text) to authenticated;

create or replace function public.phone_verification_status()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.phone_verification_status() from public, anon;
grant execute on function public.phone_verification_status() to authenticated;

create or replace function public.cancel_phone_verification()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  update public.phone_verification_codes
     set status = 'cancelled'
   where user_id = v_uid
     and status = 'pending';
end;
$$;

revoke all on function public.cancel_phone_verification() from public, anon;
grant execute on function public.cancel_phone_verification() to authenticated;

create or replace function public.set_vendor_whatsapp_alerts(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_vp_id uuid;
  v_phone text;
  v_identity_id uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select id into v_vp_id from public.vendor_profiles where user_id = v_uid limit 1;
  if v_vp_id is null then
    raise exception 'no_vendor_profile' using errcode = 'P0002';
  end if;

  select phone_e164 into v_phone
  from public.verified_phones
  where user_id = v_uid and released_at is null
  limit 1;

  if v_phone is null then
    raise exception 'phone_not_verified' using errcode = 'P0001';
  end if;

  select id into v_identity_id
  from public.whatsapp_identities
  where phone_e164 = v_phone
  limit 1;

  if v_identity_id is not null then
    insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, alerts_paused, verified_at)
    values (v_vp_id, v_identity_id, not p_enabled, timezone('utc', now()))
    on conflict (vendor_profile_id) do update
      set identity_id = excluded.identity_id,
          alerts_paused = not p_enabled;
  else
    update public.vendor_whatsapp_links
       set alerts_paused = not p_enabled
     where vendor_profile_id = v_vp_id;
  end if;

  insert into public.consents (user_id, type, version, granted, granted_at, source)
  values (v_uid, 'whatsapp_optin', 'wa_optin_v1', p_enabled, timezone('utc', now()), 'vendor_settings')
  on conflict (user_id, type, version) do update
    set granted = excluded.granted,
        granted_at = excluded.granted_at,
        source = excluded.source;

  return jsonb_build_object('enabled', p_enabled, 'vendor_linked', v_identity_id is not null);
end;
$$;

revoke all on function public.set_vendor_whatsapp_alerts(boolean) from public, anon;
grant execute on function public.set_vendor_whatsapp_alerts(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Service-role webhook completion RPC: complete_phone_verification_from_whatsapp
-- ---------------------------------------------------------------------------
create or replace function public.complete_phone_verification_from_whatsapp(
  p_sender_phone text,
  p_code text,
  p_wamid text,
  p_identity_id uuid default null,
  p_accept_sender_number boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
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
$$;

revoke all on function public.complete_phone_verification_from_whatsapp(text, text, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.complete_phone_verification_from_whatsapp(text, text, text, uuid, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Admin RPCs: admin_release_verified_phone (audited) & admin_get_user_phone
-- ---------------------------------------------------------------------------
create or replace function public.admin_release_verified_phone(
  p_user_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.admin_release_verified_phone(uuid, text) from public, anon;
grant execute on function public.admin_release_verified_phone(uuid, text) to authenticated;

create or replace function public.admin_get_user_phone(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.admin_get_user_phone(uuid) from public, anon;
grant execute on function public.admin_get_user_phone(uuid) to authenticated;
