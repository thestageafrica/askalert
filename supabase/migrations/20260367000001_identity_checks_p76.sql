-- Prompt 76: harden BytID identity checks.
-- Adds public.identity_checks (environment, scores, timestamps, consent), per-user rate-limit
-- & lifetime cost-cap quota RPC, super-admin kill switch, sandbox approval guard, and admin
-- resolve actions (reset_retry / mark_manual_verified).

-- ---------------------------------------------------------------------------
-- 1. Profile columns (server-locked in vendor_profiles_guard)
-- ---------------------------------------------------------------------------
alter table public.vendor_profiles
  add column if not exists identity_check_env text,
  add column if not exists identity_consent_version text,
  add column if not exists identity_consented_at timestamptz;

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_identity_check_env_check,
  add constraint vendor_profiles_identity_check_env_check
    check (identity_check_env is null or identity_check_env in ('sandbox', 'production'));

-- Lock the new server-managed columns in vendor_profiles_guard()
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
       or new.review_items <> '{}'
       or new.reviewed_at is not null
       or new.reviewed_by is not null
       or new.submitted_at is not null
       or new.payout_status <> 'not_started'
       or new.identity_check_status <> 'self_declared'
       or new.identity_check_env is not null
       or new.guarantor_phone_last4 is not null then
      raise exception 'vendor_profile_locked' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status
     or new.verification_tiers is distinct from old.verification_tiers
     or new.review_reason is distinct from old.review_reason
     or new.review_items is distinct from old.review_items
     or new.review_requested_at is distinct from old.review_requested_at
     or new.reviewed_at is distinct from old.reviewed_at
     or new.reviewed_by is distinct from old.reviewed_by
     or new.submitted_at is distinct from old.submitted_at
     or new.payout_status is distinct from old.payout_status
     or new.identity_check_status is distinct from old.identity_check_status
     or new.identity_check_env is distinct from old.identity_check_env
     or new.guarantor_phone_last4 is distinct from old.guarantor_phone_last4
     or new.user_id is distinct from old.user_id then
    raise exception 'vendor_profile_locked' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. identity_checks table (never stores photos or raw PII)
-- ---------------------------------------------------------------------------
create table if not exists public.identity_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  provider text not null default 'bytid',
  environment text not null check (environment in ('sandbox', 'production')),
  session_id text not null check (char_length(session_id) between 1 and 120),
  provider_reference text not null check (char_length(provider_reference) between 1 and 160),
  status text not null default 'created'
    check (status in ('created', 'in_progress', 'passed', 'failed', 'expired', 'error')),
  verdict text check (verdict is null or verdict in ('matched', 'mismatch', 'manual')),
  score_data jsonb not null default '{}'::jsonb,
  error_code text,
  consent_version text,
  consented_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz
);

create index if not exists identity_checks_vendor_idx
  on public.identity_checks (vendor_profile_id, created_at desc);
create index if not exists identity_checks_user_created_idx
  on public.identity_checks (user_id, created_at desc);
create unique index if not exists identity_checks_provider_session_uidx
  on public.identity_checks (provider, session_id);

alter table public.identity_checks enable row level security;

drop policy if exists identity_checks_owner_select on public.identity_checks;
create policy identity_checks_owner_select on public.identity_checks
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists identity_checks_service_all on public.identity_checks;
create policy identity_checks_service_all on public.identity_checks
  for all to service_role
  using (true)
  with check (true);

-- ---------------------------------------------------------------------------
-- 3. Super-admin settings: kill switch + retention days
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values
  ('verification.identity_kill_switch', '{"enabled": false}'::jsonb),
  ('verification.identity_retention_days', '{"days": 30}'::jsonb)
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

  if p_key in ('verification.identity_check_enabled', 'verification.identity_kill_switch') then
    if p_value is null or jsonb_typeof(p_value -> 'enabled') is distinct from 'boolean' then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('enabled', (p_value ->> 'enabled')::boolean);
  elsif p_key = 'verification.face_check_mode' then
    if p_value is null or (p_value ->> 'mode') is distinct from 'manual' then
      raise exception 'auto_not_built' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('mode', 'manual');
  elsif p_key = 'verification.identity_retention_days' then
    if p_value is null or jsonb_typeof(p_value -> 'days') is distinct from 'number'
       or (p_value ->> 'days')::integer < 1 or (p_value ->> 'days')::integer > 365 then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('days', (p_value ->> 'days')::integer);
  else
    raise exception 'unknown_setting' using errcode = '22023';
  end if;

  insert into public.app_settings (key, value)
  values (p_key, p_value)
  on conflict (key) do update set value = excluded.value;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'verification_setting_updated', 'app_settings', null,
          jsonb_build_object('key', p_key, 'value', p_value));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Service-role quota & check lifecycle RPCs
-- ---------------------------------------------------------------------------
create or replace function public.vendor_identity_quota(p_vendor_profile_id uuid)
returns table (hour_count integer, day_count integer, lifetime_count integer)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  return query
  select
    count(*) filter (where created_at >= timezone('utc', now()) - interval '1 hour')::integer,
    count(*) filter (where created_at >= timezone('utc', now()) - interval '24 hours')::integer,
    count(*)::integer
  from public.identity_checks
  where vendor_profile_id = p_vendor_profile_id;
end;
$$;

revoke all on function public.vendor_identity_quota(uuid) from public, anon, authenticated;
grant execute on function public.vendor_identity_quota(uuid) to service_role;

create or replace function public.record_identity_check_start(
  p_user_id uuid,
  p_vendor_profile_id uuid,
  p_environment text,
  p_session_id text,
  p_reference text,
  p_consent_version text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_environment not in ('sandbox', 'production') then
    raise exception 'invalid_environment' using errcode = '22023';
  end if;

  insert into public.identity_checks (
    user_id,
    vendor_profile_id,
    provider,
    environment,
    session_id,
    provider_reference,
    status,
    consent_version,
    consented_at
  )
  values (
    p_user_id,
    p_vendor_profile_id,
    'bytid',
    p_environment,
    p_session_id,
    p_reference,
    'in_progress',
    p_consent_version,
    case when p_consent_version is not null then timezone('utc', now()) else null end
  )
  on conflict (provider, session_id) do update
    set status = excluded.status
  returning id into v_id;

  insert into private.vendor_identity_liveness (vendor_profile_id, session_id, updated_at)
  values (p_vendor_profile_id, p_session_id, timezone('utc', now()))
  on conflict (vendor_profile_id) do update
  set session_id = excluded.session_id,
      updated_at = excluded.updated_at;

  if p_consent_version is not null then
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set identity_consent_version = p_consent_version,
           identity_consented_at = timezone('utc', now())
     where id = p_vendor_profile_id;
    perform set_config('askalert.vendor_internal', 'off', true);
  end if;

  return v_id;
end;
$$;

revoke all on function public.record_identity_check_start(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_identity_check_start(uuid, uuid, text, text, text, text) to service_role;

create or replace function public.record_identity_check_outcome(
  p_vendor_profile_id uuid,
  p_environment text,
  p_result text,
  p_session_id text default null,
  p_check_status text default null,
  p_score_data jsonb default '{}'::jsonb,
  p_error_code text default null
)
returns integer
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_mismatches integer := 0;
  v_status text := p_result;
  v_row_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_environment not in ('sandbox', 'production') then
    raise exception 'invalid_environment' using errcode = '22023';
  end if;
  if p_result not in ('matched', 'mismatch', 'manual') then
    raise exception 'invalid_result' using errcode = '22023';
  end if;

  if p_result = 'mismatch' then
    update private.vendor_identity_liveness l
    set mismatches = l.mismatches + 1,
        updated_at = timezone('utc', now())
    where l.vendor_profile_id = p_vendor_profile_id
    returning l.mismatches into v_mismatches;

    if not found then
      raise exception 'no_liveness_session' using errcode = 'P0002';
    end if;

    if v_mismatches >= 2 then
      v_status := 'mismatch_final';
    end if;
  end if;

  v_row_status := coalesce(
    p_check_status,
    case
      when p_result = 'matched' then 'passed'
      when p_result = 'mismatch' then 'failed'
      else 'error'
    end
  );

  if p_session_id is not null then
    update public.identity_checks
       set status = v_row_status,
           verdict = p_result,
           score_data = coalesce(p_score_data, '{}'::jsonb),
           error_code = p_error_code,
           completed_at = timezone('utc', now())
     where vendor_profile_id = p_vendor_profile_id
       and session_id = p_session_id;
  end if;

  perform set_config('askalert.vendor_internal', 'on', true);
  update public.vendor_profiles
     set identity_check_status = v_status,
         identity_check_env = p_environment
   where id = p_vendor_profile_id;

  if not found then
    perform set_config('askalert.vendor_internal', 'off', true);
    raise exception 'no_profile' using errcode = 'P0002';
  end if;
  perform set_config('askalert.vendor_internal', 'off', true);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    'system',
    'vendor_identity_checked',
    'vendor_profiles',
    p_vendor_profile_id,
    jsonb_strip_nulls(jsonb_build_object(
      'result', p_result,
      'status', v_status,
      'environment', p_environment,
      'mismatches', v_mismatches,
      'error_code', p_error_code
    ))
  );

  -- Create a manual-review alert when the check falls back to manual or exhausts retries.
  if v_status in ('manual', 'mismatch_final') then
    if to_regclass('public.admin_notifications') is not null then
      insert into public.admin_notifications (
        type,
        severity,
        title,
        body,
        entity_type,
        entity_id,
        deep_link,
        dedupe_key,
        audience
      )
      values (
        'system',
        'warn',
        'Manual identity check needed',
        'A vendor face check needs a manual review before approval.',
        'vendor_profile',
        p_vendor_profile_id::text,
        '/vendors/detail/?id=' || p_vendor_profile_id::text,
        'vendor-manual-id-' || p_vendor_profile_id::text || '-' || v_status,
        'all'
      )
      on conflict do nothing;
    end if;
  end if;

  return v_mismatches;
end;
$$;

revoke all on function public.record_identity_check_outcome(uuid, text, text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_identity_check_outcome(uuid, text, text, text, text, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Admin resolve action: reset_retry | mark_manual_verified (audited)
-- ---------------------------------------------------------------------------
create or replace function public.admin_resolve_identity_check(
  p_vendor_profile_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_profile public.vendor_profiles;
  v_new_status text;
  v_new_env text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_action not in ('reset_retry', 'mark_manual_verified') then
    raise exception 'unknown_action' using errcode = '22023';
  end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_profile from public.vendor_profiles where id = p_vendor_profile_id for update;
  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  if p_action = 'reset_retry' then
    v_new_status := 'self_declared';
    v_new_env := null;
    delete from private.vendor_identity_liveness where vendor_profile_id = p_vendor_profile_id;
  else
    v_new_status := 'manual';
    v_new_env := 'production';
  end if;

  perform set_config('askalert.vendor_internal', 'on', true);
  update public.vendor_profiles
     set identity_check_status = v_new_status,
         identity_check_env = v_new_env,
         updated_at = timezone('utc', now())
   where id = p_vendor_profile_id;
  perform set_config('askalert.vendor_internal', 'off', true);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'vendor_identity_' || p_action,
    'vendor_profiles',
    p_vendor_profile_id,
    jsonb_build_object(
      'from_status', v_profile.identity_check_status,
      'to_status', v_new_status,
      'from_env', v_profile.identity_check_env,
      'to_env', v_new_env,
      'reason', v_reason
    )
  );

  return jsonb_build_object('status', v_new_status, 'environment', v_new_env);
end;
$$;

revoke all on function public.admin_resolve_identity_check(uuid, text, text) from public, anon;
grant execute on function public.admin_resolve_identity_check(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Expose identity_check_env, kill_switch, and identity_checks in admin_get_vendor()
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_vendor(p_vendor_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.vendor_profiles;
  v_sensitive boolean;
  v_payout jsonb;
  v_checks jsonb := '[]'::jsonb;
  v_id_checks jsonb := '[]'::jsonb;
  v_setting_on boolean;
  v_kill_switch boolean;
  v_setting_mode text;
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_sensitive := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);

  select * into v_profile from public.vendor_profiles where id = p_vendor_profile_id;
  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'bank_name', d.bank_name,
    'account_name', d.account_name,
    'account_number_last4', d.account_number_last4
  ) into v_payout
  from public.vendor_payout_details d
  where d.vendor_profile_id = p_vendor_profile_id;

  select coalesce((value ->> 'enabled')::boolean, false) into v_setting_on
  from public.app_settings where key = 'verification.identity_check_enabled';
  select coalesce((value ->> 'enabled')::boolean, false) into v_kill_switch
  from public.app_settings where key = 'verification.identity_kill_switch';
  select coalesce(value ->> 'mode', 'manual') into v_setting_mode
  from public.app_settings where key = 'verification.face_check_mode';

  if v_sensitive then
    select coalesce(jsonb_agg(jsonb_build_object(
      'check_key', c.check_key,
      'recorded_by', c.recorded_by,
      'recorded_at', c.recorded_at,
      'note', c.note,
      'data', c.data
    ) order by c.recorded_at), '[]'::jsonb)
    into v_checks
    from public.vendor_review_checks c
    where c.vendor_profile_id = p_vendor_profile_id;

    select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
    into v_id_checks
    from (
      select
        ic.created_at,
        jsonb_build_object(
          'id', ic.id,
          'provider', ic.provider,
          'environment', ic.environment,
          'status', ic.status,
          'verdict', ic.verdict,
          'error_code', ic.error_code,
          'created_at', ic.created_at,
          'completed_at', ic.completed_at
        ) as item
      from public.identity_checks ic
      where ic.vendor_profile_id = p_vendor_profile_id
      order by ic.created_at desc
      limit 5
    ) recent;
  end if;

  v_result := jsonb_build_object(
    'id', v_profile.id,
    'entity_type', v_profile.entity_type::text,
    'display_name', v_profile.display_name,
    'legal_name', v_profile.legal_name,
    'date_of_birth', v_profile.date_of_birth,
    'home_address', v_profile.home_address,
    'business_name', v_profile.business_name,
    'business_address', v_profile.business_address,
    'business_description', v_profile.business_description,
    'rc_or_bn_number', v_profile.rc_or_bn_number,
    'status', v_profile.status::text,
    'verification_tiers', to_jsonb(v_profile.verification_tiers),
    'category_slugs', to_jsonb(v_profile.category_slugs),
    'area_slugs', to_jsonb(v_profile.area_slugs),
    'weekly_hours', v_profile.weekly_hours,
    'blackout_dates', to_jsonb(v_profile.blackout_dates),
    'type_slugs_by_category', coalesce(v_profile.onboarding_data -> 'typeSlugsByCategory', '{}'::jsonb),
    'service_slugs_by_category', coalesce(v_profile.onboarding_data -> 'serviceSlugsByCategory', '{}'::jsonb),
    'service_rate_cards', coalesce(v_profile.onboarding_data -> 'serviceRateCards', '[]'::jsonb),
    'payout_status', v_profile.payout_status,
    'payout', v_payout,
    'submitted_at', v_profile.submitted_at,
    'reviewed_at', v_profile.reviewed_at,
    'review_reason', v_profile.review_reason,
    'review_items', to_jsonb(v_profile.review_items),
    'missing_items', to_jsonb(public.vendor_requirements_met(p_vendor_profile_id)),
    'required_checks', to_jsonb(public.vendor_review_required_checks(p_vendor_profile_id)),
    'can_see_sensitive', v_sensitive
  );

  if v_sensitive then
    v_result := v_result || jsonb_build_object(
      'id_number_kind', v_profile.id_number_kind,
      'id_last4', coalesce(v_profile.nin_last4, v_profile.bvn_last4),
      'identity_check_status', v_profile.identity_check_status,
      'identity_check_env', v_profile.identity_check_env,
      'identity_check_enabled', coalesce(v_setting_on, false),
      'identity_kill_switch', coalesce(v_kill_switch, false),
      'face_check_mode', v_setting_mode,
      'identity_checks', v_id_checks,
      'guarantor', jsonb_build_object(
        'name', v_profile.guarantor_name,
        'relationship', v_profile.guarantor_relationship,
        'phone_last4', v_profile.guarantor_phone_last4
      ),
      'checks', v_checks,
      'document_blockers', public.vendor_document_approval_blockers(p_vendor_profile_id)
    );
  end if;

  return v_result;
end;
$$;

revoke all on function public.admin_get_vendor(uuid) from public, anon;
grant execute on function public.admin_get_vendor(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Block Approve when identity check was satisfied by a SANDBOX result
-- ---------------------------------------------------------------------------
create or replace function public.admin_review_vendor(
  p_vendor_id uuid,
  p_action text,
  p_reason text default '',
  p_message text default '',
  p_tier text default null,
  p_items text[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.vendor_profiles;
  v_from text;
  v_to text;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_message text := btrim(coalesce(p_message, ''));
  v_missing text[];
  v_open text[];
  v_blockers jsonb;
  v_requested text;
  v_tiers public.vendor_verification_tier[];
  v_item text;
  v_items text[] := coalesce(p_items, '{}');
  v_identity_on boolean := false;
begin
  if p_action in ('approve', 'reject', 'suspend', 'unsuspend') then
    if not public.has_admin_role(array['admin_super', 'admin_operations']) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
  elsif p_action = 'request_info' then
    if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
  else
    raise exception 'unknown_action' using errcode = '22023';
  end if;

  select * into v_profile from public.vendor_profiles where id = p_vendor_id for update;
  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;
  v_from := v_profile.status::text;

  if v_message <> '' and (v_message ~ '[0-9][0-9 -]{8,}[0-9]' or position('@' in v_message) > 0) then
    raise exception 'message_has_personal_data' using errcode = '22023';
  end if;
  if char_length(v_message) > 1000 or char_length(v_reason) > 500 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;

  if p_action = 'approve' then
    if v_from <> 'pending_review' then
      raise exception 'not_pending' using errcode = 'P0001';
    end if;

    v_missing := public.vendor_requirements_met(p_vendor_id);
    if cardinality(v_missing) > 0 then
      raise exception 'incomplete:%', array_to_string(v_missing, ',') using errcode = 'P0001';
    end if;

    -- Prompt 76: a sandbox identity check can never satisfy the production approval gate.
    select coalesce((value ->> 'enabled')::boolean, false) into v_identity_on
    from public.app_settings where key = 'verification.identity_check_enabled';
    if coalesce(v_identity_on, false)
       and v_profile.identity_check_env = 'sandbox'
       and v_profile.identity_check_status = 'matched' then
      raise exception 'sandbox_identity_cannot_approve' using errcode = 'P0001';
    end if;

    v_blockers := public.vendor_document_approval_blockers(p_vendor_id);
    if jsonb_array_length(v_blockers) > 0 then
      raise exception 'document_blockers:%', (
        select string_agg(distinct b ->> 'reason', ',') from jsonb_array_elements(v_blockers) as b
      ) using errcode = 'P0001';
    end if;

    v_open := public.vendor_review_open_checks(p_vendor_id);
    if cardinality(v_open) > 0 then
      raise exception 'checklist_open:%', array_to_string(v_open, ',') using errcode = 'P0001';
    end if;

    v_requested := coalesce(nullif(btrim(coalesce(p_tier, '')), ''),
                            case when v_profile.entity_type::text = 'business' then 'business' else 'id' end);
    if v_requested not in ('phone', 'id', 'business') then
      raise exception 'tier_not_available' using errcode = '22023';
    end if;
    if v_requested = 'business' and v_profile.entity_type::text <> 'business' then
      raise exception 'tier_not_supported' using errcode = '22023';
    end if;
    v_tiers := case v_requested
      when 'phone' then array['phone']::public.vendor_verification_tier[]
      when 'id' then array['phone', 'id']::public.vendor_verification_tier[]
      else array['phone', 'id', 'business']::public.vendor_verification_tier[]
    end;

    v_to := 'approved';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
    set status = 'approved'::public.vendor_profile_status,
        verification_tiers = v_tiers,
        review_reason = null,
        review_items = '{}',
        reviewed_at = timezone('utc', now()),
        reviewed_by = auth.uid(),
        updated_at = timezone('utc', now())
    where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    insert into public.user_roles (user_id, role, status)
    values (v_profile.user_id, 'vendor', 'active')
    on conflict (user_id, role) do update set status = 'active';

  elsif p_action = 'request_info' then
    if v_from <> 'pending_review' then
      raise exception 'not_pending' using errcode = 'P0001';
    end if;
    if cardinality(v_items) < 1 or cardinality(v_items) > 30 then
      raise exception 'items_required' using errcode = '22023';
    end if;
    foreach v_item in array v_items loop
      if v_item !~ '^(doc:[a-z_]+|licence:[a-z0-9-]{1,60}/[a-z0-9-]{1,80}:[a-z0-9-]{1,80}|[a-z_]{2,40})$' then
        raise exception 'invalid_items' using errcode = '22023';
      end if;
    end loop;
    if char_length(v_message) < 5 then
      raise exception 'message_required' using errcode = '22023';
    end if;

    v_to := 'needs_info';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
    set status = 'needs_info'::public.vendor_profile_status,
        review_reason = v_message,
        review_items = v_items,
        reviewed_at = timezone('utc', now()),
        reviewed_by = auth.uid(),
        updated_at = timezone('utc', now())
    where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    delete from public.vendor_review_checks where vendor_profile_id = p_vendor_id;

    insert into public.user_roles (user_id, role, status)
    values (v_profile.user_id, 'vendor', 'pending')
    on conflict (user_id, role) do update set status = 'pending';

  elsif p_action = 'reject' then
    if v_from not in ('pending_review', 'needs_info') then
      raise exception 'not_reviewable' using errcode = 'P0001';
    end if;
    if char_length(v_reason) < 5 then
      raise exception 'reason_required' using errcode = '22023';
    end if;
    if char_length(v_message) < 5 then
      raise exception 'message_required' using errcode = '22023';
    end if;

    v_to := 'rejected';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
    set status = 'rejected'::public.vendor_profile_status,
        review_reason = v_message,
        review_items = '{}',
        reviewed_at = timezone('utc', now()),
        reviewed_by = auth.uid(),
        updated_at = timezone('utc', now())
    where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    delete from public.vendor_review_checks where vendor_profile_id = p_vendor_id;

    insert into public.user_roles (user_id, role, status)
    values (v_profile.user_id, 'vendor', 'pending')
    on conflict (user_id, role) do update set status = 'pending';

  elsif p_action = 'suspend' then
    if v_from <> 'approved' then
      raise exception 'not_approved' using errcode = 'P0001';
    end if;
    if char_length(v_reason) < 5 then
      raise exception 'reason_required' using errcode = '22023';
    end if;

    v_to := 'suspended';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
    set status = 'suspended'::public.vendor_profile_status,
        review_reason = nullif(v_message, ''),
        reviewed_at = timezone('utc', now()),
        reviewed_by = auth.uid(),
        updated_at = timezone('utc', now())
    where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    update public.user_roles
    set status = 'suspended'
    where user_id = v_profile.user_id and role = 'vendor';

  else -- unsuspend
    if v_from <> 'suspended' then
      raise exception 'not_suspended' using errcode = 'P0001';
    end if;
    if char_length(v_reason) < 5 then
      raise exception 'reason_required' using errcode = '22023';
    end if;

    v_to := 'approved';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
    set status = 'approved'::public.vendor_profile_status,
        review_reason = null,
        reviewed_at = timezone('utc', now()),
        reviewed_by = auth.uid(),
        updated_at = timezone('utc', now())
    where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    update public.user_roles
    set status = 'active'
    where user_id = v_profile.user_id and role = 'vendor';
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'vendor_' || p_action,
    'vendor_profiles',
    p_vendor_id,
    jsonb_strip_nulls(jsonb_build_object(
      'from', v_from,
      'to', v_to,
      'reason', nullif(v_reason, ''),
      'message', nullif(v_message, ''),
      'items', case when p_action = 'request_info' then to_jsonb(v_items) else null end,
      'tiers', case when p_action = 'approve' then to_jsonb(v_tiers) else null end
    ))
  );

  return jsonb_build_object('status', v_to);
end;
$$;

revoke all on function public.admin_review_vendor(uuid, text, text, text, text, text[]) from public, anon;
grant execute on function public.admin_review_vendor(uuid, text, text, text, text, text[]) to authenticated;
