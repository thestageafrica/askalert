-- Prompt 71: verification rules by vendor type.
-- The server decides what a vendor must have. The wizard only shows it.
-- Down steps: supabase/rollbacks/20260361_vendor_verification_rules_down.sql

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.vendor_profiles
  add column if not exists rc_or_bn_number text not null default '',
  add column if not exists guarantor_name text not null default '',
  add column if not exists guarantor_relationship text not null default '',
  add column if not exists guarantor_phone_last4 text,
  add column if not exists identity_check_status text not null default 'self_declared';

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_rc_or_bn_check,
  add constraint vendor_profiles_rc_or_bn_check
    check (char_length(rc_or_bn_number) <= 40),
  drop constraint if exists vendor_profiles_guarantor_last4_check,
  add constraint vendor_profiles_guarantor_last4_check
    check (guarantor_phone_last4 is null or guarantor_phone_last4 ~ '^[0-9]{4}$'),
  drop constraint if exists vendor_profiles_identity_check_status_check,
  add constraint vendor_profiles_identity_check_status_check
    check (identity_check_status in ('self_declared', 'matched', 'mismatch', 'mismatch_final', 'manual'));

alter table public.vendor_documents
  add column if not exists service_ref text,
  add column if not exists requirement_key text,
  add column if not exists capture_purpose text,
  add column if not exists challenge text;

alter table public.vendor_documents
  drop constraint if exists vendor_documents_service_ref_check,
  add constraint vendor_documents_service_ref_check
    check (service_ref is null or service_ref ~ '^[a-z0-9-]{1,60}/[a-z0-9-]{1,80}$'),
  drop constraint if exists vendor_documents_requirement_key_check,
  add constraint vendor_documents_requirement_key_check
    check (requirement_key is null or requirement_key ~ '^[a-z0-9-]{1,80}$'),
  drop constraint if exists vendor_documents_capture_purpose_check,
  add constraint vendor_documents_capture_purpose_check
    check (capture_purpose is null or capture_purpose in ('onboarding', 'inspection')),
  drop constraint if exists vendor_documents_challenge_check,
  add constraint vendor_documents_challenge_check
    check (challenge is null or challenge in ('blink', 'turn_left', 'turn_right'));

create index if not exists vendor_documents_service_ref_idx
  on public.vendor_documents (vendor_profile_id, service_ref)
  where service_ref is not null;

-- ---------------------------------------------------------------------------
-- 2. The identity check result is set by the server only.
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
       or new.payout_status <> 'not_started'
       or new.identity_check_status <> 'self_declared'
       or new.guarantor_phone_last4 is not null then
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
     or new.identity_check_status is distinct from old.identity_check_status
     or new.guarantor_phone_last4 is distinct from old.guarantor_phone_last4
     or new.user_id is distinct from old.user_id then
    raise exception 'vendor_profile_locked' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Admin role helper: true when the signed-in person holds one of these roles.
-- ---------------------------------------------------------------------------
create or replace function public.has_admin_role(p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.status = 'active'
      and ur.role = any (p_roles)
  );
$$;

revoke all on function public.has_admin_role(text[]) from public, anon;
grant execute on function public.has_admin_role(text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Guarantor. The phone is encrypted. Only the last 4 digits sit on the profile.
-- ---------------------------------------------------------------------------
insert into private.app_keys (name, key)
values ('vendor_guarantor', gen_random_uuid()::text || gen_random_uuid()::text)
on conflict (name) do nothing;

create table if not exists private.vendor_guarantor_phones (
  vendor_profile_id uuid primary key references public.vendor_profiles (id) on delete cascade,
  ciphertext bytea not null,
  updated_at timestamptz not null default timezone('utc', now())
);

revoke all on all tables in schema private from public, anon, authenticated;

-- Saves the guarantor. p_phone may be null to change the name or relationship only.
create or replace function public.save_vendor_guarantor(
  p_name text,
  p_relationship text,
  p_phone text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions, private
as $$
declare
  v_profile uuid;
  v_key text;
  v_name text := btrim(coalesce(p_name, ''));
  v_relationship text := btrim(coalesce(p_relationship, ''));
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'invalid_guarantor_name' using errcode = '22023';
  end if;
  if char_length(v_relationship) < 2 or char_length(v_relationship) > 60 then
    raise exception 'invalid_guarantor_relationship' using errcode = '22023';
  end if;
  if p_phone is not null and p_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'invalid_guarantor_phone' using errcode = '22023';
  end if;

  select id into v_profile from public.vendor_profiles where user_id = auth.uid();
  if v_profile is null then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  if p_phone is not null then
    select key into v_key from private.app_keys where name = 'vendor_guarantor';
    insert into private.vendor_guarantor_phones (vendor_profile_id, ciphertext, updated_at)
    values (v_profile, pgp_sym_encrypt(p_phone, v_key), timezone('utc', now()))
    on conflict (vendor_profile_id) do update
    set ciphertext = excluded.ciphertext,
        updated_at = excluded.updated_at;
  end if;

  perform set_config('askalert.vendor_internal', 'on', true);
  update public.vendor_profiles
  set guarantor_name = v_name,
      guarantor_relationship = v_relationship,
      guarantor_phone_last4 = case when p_phone is not null then right(p_phone, 4) else guarantor_phone_last4 end
  where id = v_profile;
  perform set_config('askalert.vendor_internal', 'off', true);
end;
$$;

revoke all on function public.save_vendor_guarantor(text, text, text) from public, anon;
grant execute on function public.save_vendor_guarantor(text, text, text) to authenticated;

-- The only way to read the full guarantor number. Needs a reason. Always audited.
create or replace function public.admin_reveal_guarantor_phone(
  p_vendor_profile_id uuid,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = public, extensions, private
as $$
declare
  v_key text;
  v_cipher bytea;
  v_phone text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select ciphertext into v_cipher
  from private.vendor_guarantor_phones
  where vendor_profile_id = p_vendor_profile_id;

  if v_cipher is null then
    raise exception 'no_guarantor_phone' using errcode = 'P0002';
  end if;

  select key into v_key from private.app_keys where name = 'vendor_guarantor';
  v_phone := pgp_sym_decrypt(v_cipher, v_key);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'guarantor_phone_revealed',
    'vendor_profiles',
    p_vendor_profile_id,
    jsonb_build_object('reason', left(btrim(p_reason), 200))
  );

  return v_phone;
end;
$$;

revoke all on function public.admin_reveal_guarantor_phone(uuid, text) from public, anon;
grant execute on function public.admin_reveal_guarantor_phone(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Catalog rules the server reads. Keyed by slug, so they work for every seeded service.
--    presence_checks: true = on, false = off, null = use the default.
--    Turning a check off never deletes a file a vendor already uploaded.
-- ---------------------------------------------------------------------------
create table if not exists public.catalog_category_rules (
  category_slug text primary key check (category_slug ~ '^[a-z0-9-]{1,60}$'),
  presence_checks boolean,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.catalog_service_rules (
  category_slug text not null check (category_slug ~ '^[a-z0-9-]{1,60}$'),
  service_slug text not null check (service_slug ~ '^[a-z0-9-]{1,80}$'),
  inspection_type text check (inspection_type is null or inspection_type in ('home_visit', 'site_measure', 'workshop_diagnostic')),
  regulated boolean not null default false,
  required_documents jsonb not null default '[]'::jsonb,
  presence_checks boolean,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (category_slug, service_slug)
);

alter table public.catalog_category_rules enable row level security;
alter table public.catalog_service_rules enable row level security;

drop policy if exists catalog_category_rules_read on public.catalog_category_rules;
create policy catalog_category_rules_read on public.catalog_category_rules
  for select to authenticated using (true);

drop policy if exists catalog_service_rules_read on public.catalog_service_rules;
create policy catalog_service_rules_read on public.catalog_service_rules
  for select to authenticated using (true);

revoke all on public.catalog_category_rules from public, anon, authenticated;
revoke all on public.catalog_service_rules from public, anon, authenticated;
grant select on public.catalog_category_rules to authenticated;
grant select on public.catalog_service_rules to authenticated;

-- Seed from the catalog files. A rerun refreshes the facts and keeps any admin choice.
insert into public.catalog_service_rules
  (category_slug, service_slug, inspection_type, regulated, required_documents)
values
  ('auto-services', 'diagnostics-and-inspection', 'workshop_diagnostic', false, '[]'::jsonb),
  ('auto-services', 'engine-and-mechanical-repair', 'workshop_diagnostic', false, '[]'::jsonb),
  ('auto-services', 'auto-electrical', 'workshop_diagnostic', false, '[]'::jsonb),
  ('auto-services', 'car-ac', 'workshop_diagnostic', false, '[]'::jsonb),
  ('auto-services', 'brakes-and-suspension', 'workshop_diagnostic', false, '[]'::jsonb),
  ('auto-services', 'tyres-and-wheels', null, false, '[]'::jsonb),
  ('auto-services', 'car-wash-and-detailing', null, false, '[]'::jsonb),
  ('auto-services', 'towing', null, false, '[]'::jsonb),
  ('auto-services', 'car-rental-with-driver', null, false, '[]'::jsonb),
  ('auto-services', 'airport-transfer', null, false, '[]'::jsonb),
  ('auto-services', 'self-drive-car-rental', null, false, '[]'::jsonb),
  ('beauty-at-home', 'makeup', null, false, '[]'::jsonb),
  ('beauty-at-home', 'hair', null, false, '[]'::jsonb),
  ('beauty-at-home', 'gele', null, false, '[]'::jsonb),
  ('beauty-at-home', 'nails', null, false, '[]'::jsonb),
  ('beauty-at-home', 'lashes', null, false, '[]'::jsonb),
  ('carpentry', 'custom-furniture', 'site_measure', false, '[]'::jsonb),
  ('carpentry', 'kitchen-cabinets', 'site_measure', false, '[]'::jsonb),
  ('carpentry', 'pop-and-ceilings', 'site_measure', false, '[]'::jsonb),
  ('carpentry', 'painting', 'site_measure', false, '[]'::jsonb),
  ('carpentry', 'doors-and-frames', 'site_measure', false, '[]'::jsonb),
  ('carpentry', 'wall-panelling', 'site_measure', false, '[]'::jsonb),
  ('carpentry', 'flooring', 'site_measure', false, '[]'::jsonb),
  ('events', 'catering', null, false, '[]'::jsonb),
  ('events', 'small-chops', null, false, '[]'::jsonb),
  ('events', 'cakes', null, false, '[]'::jsonb),
  ('events', 'drinks-bar', null, false, '[]'::jsonb),
  ('events', 'photography', null, false, '[]'::jsonb),
  ('events', 'videography', null, false, '[]'::jsonb),
  ('events', 'mc', null, false, '[]'::jsonb),
  ('events', 'dj', null, false, '[]'::jsonb),
  ('events', 'live-band', null, false, '[]'::jsonb),
  ('events', 'decor', null, false, '[]'::jsonb),
  ('events', 'makeup-gele', null, false, '[]'::jsonb),
  ('events', 'canopy-chairs-tables', null, false, '[]'::jsonb),
  ('events', 'event-planning', null, false, '[]'::jsonb),
  ('events', 'ushers', null, false, '[]'::jsonb),
  ('events', 'sound-lighting', null, false, '[]'::jsonb),
  ('events', 'venue', null, false, '[]'::jsonb),
  ('home-care', 'deep-cleaning', null, false, '[]'::jsonb),
  ('home-care', 'laundry', null, false, '[]'::jsonb),
  ('home-care', 'ac-servicing', null, false, '[]'::jsonb),
  ('home-care', 'fumigation', null, false, '[]'::jsonb),
  ('home-care', 'ac-repair', 'home_visit', false, '[]'::jsonb),
  ('home-care', 'refrigerator-freezer-repair', 'home_visit', false, '[]'::jsonb),
  ('home-care', 'plumbing', 'home_visit', false, '[]'::jsonb),
  ('home-care', 'electrical', 'home_visit', true, '[{"key":"electrical-trade-evidence","label":"Electrical trade evidence"}]'::jsonb),
  ('home-care', 'solar-inverter', 'home_visit', false, '[]'::jsonb),
  ('home-care', 'generator-repair-servicing', 'home_visit', true, '[{"key":"generator-trade-evidence","label":"Generator trade evidence"}]'::jsonb),
  ('professional-services', 'hourly-consultation', null, false, '[]'::jsonb),
  ('professional-services', 'project-package', null, false, '[]'::jsonb),
  ('security', 'guards', null, false, '[]'::jsonb),
  ('security', 'bouncers', null, false, '[]'::jsonb),
  ('security', 'cctv-monitoring', null, false, '[]'::jsonb),
  ('security', 'patrol', null, false, '[]'::jsonb),
  ('security', 'armed-escort', null, true, '[{"key":"valid-firearms-licence","label":"Valid firearms licence"},{"key":"police-approval-letter","label":"Police approval letter"}]'::jsonb),
  ('shortlets', 'nightly', null, false, '[]'::jsonb),
  ('shortlets', 'weekly', null, false, '[]'::jsonb),
  ('shortlets', 'monthly', null, false, '[]'::jsonb),
  ('shortlets', 'airport-pickup', null, false, '[]'::jsonb),
  ('shortlets', 'cleaning', null, false, '[]'::jsonb),
  ('tailoring', 'custom-tailoring', null, false, '[]'::jsonb),
  ('tailoring', 'alterations-and-repairs', null, false, '[]'::jsonb),
  ('tailoring', 'embroidery-and-beading', null, false, '[]'::jsonb),
  ('tailoring', 'bulk-aso-ebi', null, false, '[]'::jsonb),
  ('tutors', 'home-lessons', null, false, '[]'::jsonb),
  ('tutors', 'online-lessons', null, false, '[]'::jsonb)
on conflict (category_slug, service_slug) do update
set inspection_type = excluded.inspection_type,
    regulated = excluded.regulated,
    required_documents = excluded.required_documents;

-- Seeded switches. Every home_visit and site_measure service is on by default (no row needed).
-- Whole categories and one service are switched on here. Everything else stays at the default (off).
insert into public.catalog_category_rules (category_slug, presence_checks)
values ('beauty-at-home', true), ('security', true)
on conflict (category_slug) do nothing;

update public.catalog_service_rules
set presence_checks = true
where category_slug = 'tutors' and service_slug = 'home-lessons' and presence_checks is null;

-- ---------------------------------------------------------------------------
-- 6. Does this service need presence checks?
--    Service setting wins over category. If neither is set: on for home_visit and site_measure.
-- ---------------------------------------------------------------------------
create or replace function public.presence_checks_required(p_category text, p_service text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select s.presence_checks from public.catalog_service_rules s
      where s.category_slug = p_category and s.service_slug = p_service),
    (select c.presence_checks from public.catalog_category_rules c
      where c.category_slug = p_category),
    (select s.inspection_type in ('home_visit', 'site_measure') from public.catalog_service_rules s
      where s.category_slug = p_category and s.service_slug = p_service),
    false
  );
$$;

revoke all on function public.presence_checks_required(text, text) from public, anon;
grant execute on function public.presence_checks_required(text, text) to authenticated, service_role;

-- Admin: switch presence checks for a category (p_service null) or one service.
-- p_value null puts it back to the default. Super admin and operations only.
create or replace function public.set_presence_checks(
  p_category text,
  p_service text,
  p_value boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_category is null or p_category !~ '^[a-z0-9-]{1,60}$' then
    raise exception 'invalid_category' using errcode = '22023';
  end if;
  if p_service is not null and p_service !~ '^[a-z0-9-]{1,80}$' then
    raise exception 'invalid_service' using errcode = '22023';
  end if;

  if p_service is null then
    insert into public.catalog_category_rules (category_slug, presence_checks, updated_by, updated_at)
    values (p_category, p_value, auth.uid(), timezone('utc', now()))
    on conflict (category_slug) do update
    set presence_checks = excluded.presence_checks,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
  else
    insert into public.catalog_service_rules (category_slug, service_slug, presence_checks, updated_by, updated_at)
    values (p_category, p_service, p_value, auth.uid(), timezone('utc', now()))
    on conflict (category_slug, service_slug) do update
    set presence_checks = excluded.presence_checks,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'presence_checks_changed',
    case when p_service is null then 'catalog_category_rules' else 'catalog_service_rules' end,
    null,
    jsonb_build_object(
      'category', p_category,
      'service', p_service,
      'value', case when p_value is null then 'default' when p_value then 'on' else 'off' end
    )
  );
end;
$$;

revoke all on function public.set_presence_checks(text, text, boolean) from public, anon;
grant execute on function public.set_presence_checks(text, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Super admin settings: the identity check and the face check mode.
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values
  ('verification.identity_check_enabled', '{"enabled": false}'::jsonb),
  ('verification.face_check_mode', '{"mode": "manual"}'::jsonb)
on conflict (key) do nothing;

create or replace function public.set_verification_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if p_key = 'verification.identity_check_enabled' then
    if p_value is null or jsonb_typeof(p_value -> 'enabled') is distinct from 'boolean' then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('enabled', (p_value ->> 'enabled')::boolean);
  elsif p_key = 'verification.face_check_mode' then
    if p_value is null or (p_value ->> 'mode') is distinct from 'manual' then
      -- Automatic matching is not built yet. Only manual review can be saved.
      raise exception 'auto_not_built' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('mode', 'manual');
  else
    raise exception 'unknown_setting' using errcode = '22023';
  end if;

  insert into public.app_settings (key, value)
  values (p_key, p_value)
  on conflict (key) do update set value = excluded.value;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'verification_setting_changed', 'app_settings', null,
          jsonb_build_object('key', p_key, 'value', p_value));
end;
$$;

revoke all on function public.set_verification_setting(text, jsonb) from public, anon;
grant execute on function public.set_verification_setting(text, jsonb) to authenticated;

-- The identity check result is recorded by record_vendor_identity_check() in the next migration,
-- 20260361000002_vendor_identity_check_inputs.sql, next to the private table that counts mismatches.

-- ---------------------------------------------------------------------------
-- 8. What is still missing for this vendor. Submit and approve both call this.
--    Item names: plain keys, doc:<kind>, licence:<category>/<service>:<document key>.
-- ---------------------------------------------------------------------------
-- A file counts when it is stored, not rejected, and not past its expiry date.
create or replace function public.vendor_usable_documents(p_vendor_profile_id uuid)
returns setof public.vendor_documents
language sql
stable
security definer
set search_path = public
as $$
  select d.*
  from public.vendor_documents d
  where d.vendor_profile_id = p_vendor_profile_id
    and d.status in ('uploaded', 'scanning', 'scan_not_configured', 'clean')
    and (d.expires_at is null or d.expires_at > timezone('utc', now()));
$$;

revoke all on function public.vendor_usable_documents(uuid) from public, anon, authenticated;

create or replace function public.vendor_requirements_met(p_vendor_profile_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.vendor_profiles;
  v_missing text[] := '{}';
  v_needs_presence boolean := false;
  v_category text;
  v_service text;
  v_services jsonb;
  v_rule public.catalog_service_rules;
  v_doc jsonb;
  v_ref text;
  v_identity_check_on boolean;
  v_identity_check_done boolean;
begin
  select * into v_profile from public.vendor_profiles where id = p_vendor_profile_id;
  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  if not (
    v_profile.user_id = auth.uid()
    or public.is_admin()
    or coalesce(auth.role(), '') = 'service_role'
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_missing := public.vendor_profile_missing_fields(v_profile);

  select coalesce((value ->> 'enabled')::boolean, false) into v_identity_check_on
  from public.app_settings where key = 'verification.identity_check_enabled';

  -- Both types: government ID, selfie with ID, passport photo.
  -- With the identity check on, the face check must be finished before submit. Finished means
  -- matched, left for an admin (manual), or mismatched twice (mismatch_final). One mismatch is
  -- not finished, because the vendor can try once more.
  -- With the check off, the camera live face is asked for instead, unless the vendor already
  -- finished the check, so turning the switch off never strands someone who did the work.
  -- Mirrors faceCheckRequired() and onboardingLiveFaceRequired() in
  -- packages/db/src/vendor-verification.ts.
  if not exists (select 1 from public.vendor_usable_documents(p_vendor_profile_id) d where d.kind::text = 'government_id') then
    v_missing := v_missing || 'doc:government_id'::text;
  end if;
  if not exists (select 1 from public.vendor_usable_documents(p_vendor_profile_id) d where d.kind::text = 'selfie_with_id') then
    v_missing := v_missing || 'doc:selfie_with_id'::text;
  end if;
  if not exists (select 1 from public.vendor_usable_documents(p_vendor_profile_id) d where d.kind::text = 'passport_photo') then
    v_missing := v_missing || 'doc:passport_photo'::text;
  end if;
  v_identity_check_done := v_profile.identity_check_status in ('matched', 'manual', 'mismatch_final');

  if not coalesce(v_identity_check_on, false)
     and not v_identity_check_done
     and not exists (
       select 1 from public.vendor_usable_documents(p_vendor_profile_id) d
       where d.kind::text = 'live_face' and coalesce(d.capture_purpose, 'onboarding') = 'onboarding'
     ) then
    v_missing := v_missing || 'doc:live_face'::text;
  end if;
  if coalesce(v_identity_check_on, false) and not v_identity_check_done then
    v_missing := v_missing || 'face_check'::text;
  end if;

  -- Registered business adds the number and two documents.
  if v_profile.entity_type::text = 'business' then
    if char_length(btrim(coalesce(v_profile.rc_or_bn_number, ''))) = 0 then
      v_missing := v_missing || 'rc_or_bn_number'::text;
    end if;
    if not exists (select 1 from public.vendor_usable_documents(p_vendor_profile_id) d where d.kind::text = 'business_registration') then
      v_missing := v_missing || 'doc:business_registration'::text;
    end if;
    if not exists (select 1 from public.vendor_usable_documents(p_vendor_profile_id) d where d.kind::text = 'business_address_proof') then
      v_missing := v_missing || 'doc:business_address_proof'::text;
    end if;
  end if;

  -- Walk the services the vendor picked.
  v_services := coalesce(v_profile.onboarding_data -> 'serviceSlugsByCategory', '{}'::jsonb);
  foreach v_category in array coalesce(v_profile.category_slugs, '{}') loop
    if jsonb_typeof(v_services -> v_category) is distinct from 'array' then
      continue;
    end if;
    for v_service in select jsonb_array_elements_text(v_services -> v_category) loop
      if public.presence_checks_required(v_category, v_service) then
        v_needs_presence := true;
      end if;

      select * into v_rule
      from public.catalog_service_rules r
      where r.category_slug = v_category and r.service_slug = v_service;

      if found and v_rule.regulated then
        for v_doc in select jsonb_array_elements(v_rule.required_documents) loop
          v_ref := v_category || '/' || v_service;
          if not exists (
            select 1 from public.vendor_usable_documents(p_vendor_profile_id) d
            where d.kind::text = 'licence'
              and d.service_ref = v_ref
              and d.requirement_key = (v_doc ->> 'key')
          ) then
            v_missing := v_missing || ('licence:' || v_ref || ':' || (v_doc ->> 'key'));
          end if;
        end loop;
      end if;
    end loop;
  end loop;

  -- Presence checks: guarantor, proof of address, work sample.
  if v_needs_presence then
    if char_length(btrim(coalesce(v_profile.guarantor_name, ''))) < 2 then
      v_missing := v_missing || 'guarantor_name'::text;
    end if;
    if char_length(btrim(coalesce(v_profile.guarantor_relationship, ''))) < 2 then
      v_missing := v_missing || 'guarantor_relationship'::text;
    end if;
    if v_profile.guarantor_phone_last4 is null then
      v_missing := v_missing || 'guarantor_phone'::text;
    end if;
    if not exists (select 1 from public.vendor_usable_documents(p_vendor_profile_id) d where d.kind::text = 'guarantor_id') then
      v_missing := v_missing || 'doc:guarantor_id'::text;
    end if;
    if not exists (select 1 from public.vendor_usable_documents(p_vendor_profile_id) d where d.kind::text = 'proof_of_address') then
      v_missing := v_missing || 'doc:proof_of_address'::text;
    end if;
    if not exists (select 1 from public.vendor_usable_documents(p_vendor_profile_id) d where d.kind::text = 'work_sample') then
      v_missing := v_missing || 'doc:work_sample'::text;
    end if;
  end if;

  return v_missing;
end;
$$;

revoke all on function public.vendor_requirements_met(uuid) from public, anon;
grant execute on function public.vendor_requirements_met(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Submit uses the full list. ID and selfie alone no longer get through.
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

  v_missing := public.vendor_requirements_met(v_profile.id);
  if cardinality(v_missing) > 0 then
    raise exception 'incomplete:%', array_to_string(v_missing, ',') using errcode = 'P0001';
  end if;

  perform set_config('askalert.vendor_internal', 'on', true);

  -- identity_check_status is left alone. The face check ran before submit, and its result stands.
  -- With the check off it stays self_declared, and an admin confirms the ID by hand.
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

comment on function public.vendor_requirements_met(uuid) is
  'Prompt 71: everything still missing for this vendor. Submit and approve both call it.';

-- ---------------------------------------------------------------------------
-- 10. Admin file list now says which service and which capture a file belongs to.
-- ---------------------------------------------------------------------------
drop function if exists public.admin_list_vendor_documents(uuid);

create or replace function public.admin_list_vendor_documents(p_vendor_profile_id uuid)
returns table (
  id uuid,
  kind text,
  file_name text,
  mime text,
  bytes integer,
  storage_path text,
  status text,
  scanned boolean,
  scan_result jsonb,
  expires_at timestamptz,
  created_at timestamptz,
  reviewed_outcome text,
  review_note text,
  service_ref text,
  requirement_key text,
  capture_purpose text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'vendor_documents_listed',
    'vendor_documents',
    p_vendor_profile_id,
    '{}'::jsonb
  );

  return query
  select
    d.id,
    d.kind::text,
    d.file_name,
    d.mime,
    d.bytes,
    d.storage_path,
    case
      when d.status not in ('pending_upload', 'rejected')
        and d.expires_at is not null
        and d.expires_at < timezone('utc', now())
      then 'expired'
      else d.status
    end,
    d.scanned,
    d.scan_result,
    d.expires_at,
    d.created_at,
    d.reviewed_outcome,
    d.review_note,
    d.service_ref,
    d.requirement_key,
    d.capture_purpose
  from public.vendor_documents d
  where d.vendor_profile_id = p_vendor_profile_id
    and d.status <> 'pending_upload'
  order by d.created_at;
end;
$$;

revoke all on function public.admin_list_vendor_documents(uuid) from public, anon;
grant execute on function public.admin_list_vendor_documents(uuid) to authenticated;
