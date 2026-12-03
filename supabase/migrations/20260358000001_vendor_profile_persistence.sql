-- Prompt 69: vendor profile persistence.
-- Extends public.vendor_profiles (no second profile table), locks status and review fields
-- to the server, stores the NIN or BVN encrypted, and adds submit_vendor_profile().

alter type public.vendor_profile_status add value if not exists 'needs_info';

alter table public.vendor_profiles
  add column if not exists legal_name text not null default '',
  add column if not exists date_of_birth date,
  add column if not exists home_address text not null default '',
  add column if not exists business_address text not null default '',
  add column if not exists id_number_kind text,
  add column if not exists nin_last4 text,
  add column if not exists bvn_last4 text,
  add column if not exists onboarding_data jsonb not null default '{}'::jsonb,
  add column if not exists review_reason text,
  add column if not exists review_requested_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null,
  add column if not exists payout_status text not null default 'not_started';

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_id_number_kind_check,
  add constraint vendor_profiles_id_number_kind_check
    check (id_number_kind is null or id_number_kind in ('nin', 'bvn')),
  drop constraint if exists vendor_profiles_nin_last4_check,
  add constraint vendor_profiles_nin_last4_check
    check (nin_last4 is null or nin_last4 ~ '^[0-9]{4}$'),
  drop constraint if exists vendor_profiles_bvn_last4_check,
  add constraint vendor_profiles_bvn_last4_check
    check (bvn_last4 is null or bvn_last4 ~ '^[0-9]{4}$'),
  drop constraint if exists vendor_profiles_payout_status_check,
  add constraint vendor_profiles_payout_status_check
    check (payout_status in ('not_started', 'pending', 'verified', 'failed'));

-- Payout: the full account number is never stored. Bank name and last 4 only.
alter table public.vendor_payout_details
  alter column account_name drop not null;

-- ---------------------------------------------------------------------------
-- Private storage for the identity number (encrypted). Clients cannot read it.
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.app_keys (
  name text primary key,
  key text not null
);

insert into private.app_keys (name, key)
values ('vendor_identity', gen_random_uuid()::text || gen_random_uuid()::text)
on conflict (name) do nothing;

create table if not exists private.vendor_identity_numbers (
  vendor_profile_id uuid primary key references public.vendor_profiles (id) on delete cascade,
  kind text not null check (kind in ('nin', 'bvn')),
  ciphertext bytea not null,
  updated_at timestamptz not null default timezone('utc', now())
);

revoke all on all tables in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The client cannot set status, tiers, review fields or payout status.
-- ---------------------------------------------------------------------------
create or replace function public.vendor_profiles_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin()
     or coalesce(auth.role(), '') = 'service_role'
     or coalesce(current_setting('askalert.vendor_internal', true), '') = 'on' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status::text <> 'draft'
       or new.verification_tiers is distinct from array['phone']::public.vendor_verification_tier[]
       or new.review_reason is not null
       or new.reviewed_at is not null
       or new.reviewed_by is not null
       or new.submitted_at is not null
       or new.payout_status <> 'not_started' then
      raise exception 'vendor_profile_locked' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status
     or new.verification_tiers is distinct from old.verification_tiers
     or new.review_reason is distinct from old.review_reason
     or new.review_requested_at is distinct from old.review_requested_at
     or new.reviewed_at is distinct from old.reviewed_at
     or new.reviewed_by is distinct from old.reviewed_by
     or new.submitted_at is distinct from old.submitted_at
     or new.payout_status is distinct from old.payout_status
     or new.user_id is distinct from old.user_id then
    raise exception 'vendor_profile_locked' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists vendor_profiles_guard on public.vendor_profiles;
create trigger vendor_profiles_guard
before insert or update on public.vendor_profiles
for each row execute function public.vendor_profiles_guard();

-- ---------------------------------------------------------------------------
-- Save the NIN or BVN: encrypted in private storage, last 4 on the profile.
-- ---------------------------------------------------------------------------
create or replace function public.save_vendor_identity_number(p_kind text, p_number text)
returns void
language plpgsql
security definer
set search_path = public, extensions, private
as $$
declare
  v_profile uuid;
  v_digits text;
  v_key text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if p_kind not in ('nin', 'bvn') then
    raise exception 'invalid_id_kind' using errcode = '22023';
  end if;

  v_digits := regexp_replace(coalesce(p_number, ''), '[^0-9]', '', 'g');
  if char_length(v_digits) <> 11 then
    raise exception 'invalid_id_number' using errcode = '22023';
  end if;

  select id into v_profile from public.vendor_profiles where user_id = auth.uid();
  if v_profile is null then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  select key into v_key from private.app_keys where name = 'vendor_identity';

  insert into private.vendor_identity_numbers (vendor_profile_id, kind, ciphertext, updated_at)
  values (v_profile, p_kind, pgp_sym_encrypt(v_digits, v_key), timezone('utc', now()))
  on conflict (vendor_profile_id) do update
  set kind = excluded.kind,
      ciphertext = excluded.ciphertext,
      updated_at = excluded.updated_at;

  update public.vendor_profiles
  set id_number_kind = p_kind,
      nin_last4 = case when p_kind = 'nin' then right(v_digits, 4) else null end,
      bvn_last4 = case when p_kind = 'bvn' then right(v_digits, 4) else null end
  where id = v_profile;
end;
$$;

revoke all on function public.save_vendor_identity_number(text, text) from public, anon;
grant execute on function public.save_vendor_identity_number(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Required-field check used by submit_vendor_profile(). Documents come in Prompt 70.
-- ---------------------------------------------------------------------------
create or replace function public.vendor_profile_missing_fields(p_profile public.vendor_profiles)
returns text[]
language plpgsql
stable
as $$
declare
  missing text[] := '{}';
begin
  if char_length(btrim(coalesce(p_profile.display_name, ''))) < 2 then
    missing := missing || 'display_name'::text;
  end if;
  if char_length(btrim(coalesce(p_profile.legal_name, ''))) < 2 then
    missing := missing || 'legal_name'::text;
  end if;
  if p_profile.date_of_birth is null or p_profile.date_of_birth > (current_date - interval '18 years')::date then
    missing := missing || 'date_of_birth'::text;
  end if;
  if char_length(btrim(coalesce(p_profile.home_address, ''))) = 0 then
    missing := missing || 'home_address'::text;
  end if;
  if p_profile.entity_type::text = 'business' then
    if char_length(btrim(coalesce(p_profile.business_name, ''))) = 0 then
      missing := missing || 'business_name'::text;
    end if;
    if char_length(btrim(coalesce(p_profile.business_address, ''))) = 0 then
      missing := missing || 'business_address'::text;
    end if;
  end if;
  if p_profile.id_number_kind is null
     or coalesce(p_profile.nin_last4, p_profile.bvn_last4) is null then
    missing := missing || 'id_number'::text;
  end if;
  if coalesce(cardinality(p_profile.category_slugs), 0) = 0 then
    missing := missing || 'categories'::text;
  end if;
  if coalesce(cardinality(p_profile.area_slugs), 0) = 0 then
    missing := missing || 'areas'::text;
  end if;
  if not jsonb_path_exists(p_profile.weekly_hours, '$[*] ? (@.open == true)') then
    missing := missing || 'weekly_hours'::text;
  end if;
  if coalesce(jsonb_array_length(p_profile.onboarding_data -> 'serviceRateCards'), 0) = 0 then
    missing := missing || 'rate_cards'::text;
  end if;
  return missing;
end;
$$;

-- ---------------------------------------------------------------------------
-- The only way a vendor moves a profile to pending_review.
-- ---------------------------------------------------------------------------
create or replace function public.submit_vendor_profile()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.vendor_profiles;
  v_missing text[];
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  select * into v_profile
  from public.vendor_profiles
  where user_id = auth.uid()
  for update;

  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  if v_profile.status::text not in ('draft', 'rejected', 'needs_info') then
    raise exception 'already_submitted' using errcode = 'P0001';
  end if;

  v_missing := public.vendor_profile_missing_fields(v_profile);
  if cardinality(v_missing) > 0 then
    raise exception 'incomplete:%', array_to_string(v_missing, ',') using errcode = 'P0001';
  end if;

  perform set_config('askalert.vendor_internal', 'on', true);

  update public.vendor_profiles
  set status = 'pending_review'::public.vendor_profile_status,
      submitted_at = timezone('utc', now()),
      review_requested_at = timezone('utc', now()),
      review_reason = null
  where id = v_profile.id;

  perform set_config('askalert.vendor_internal', 'off', true);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'vendor_submitted',
    'vendor_profiles',
    v_profile.id,
    jsonb_build_object('entity_type', v_profile.entity_type::text)
  );

  return jsonb_build_object('status', 'pending_review');
end;
$$;

revoke all on function public.submit_vendor_profile() from public, anon;
grant execute on function public.submit_vendor_profile() to authenticated;

comment on function public.submit_vendor_profile() is
  'Prompt 69: validates required profile fields and moves the profile to pending_review.';
