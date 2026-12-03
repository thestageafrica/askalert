-- Prompt 72: admin vendor review, end to end.
-- The server decides what an admin may do and what must be true before a vendor is approved.
-- The admin screens only show it.
-- Down steps: supabase/rollbacks/20260362_admin_vendor_review_down.sql

-- ---------------------------------------------------------------------------
-- 1. What the vendor is asked to fix. Set by an admin only (see the guard below).
-- ---------------------------------------------------------------------------
alter table public.vendor_profiles
  add column if not exists review_items text[] not null default '{}';

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_review_items_check,
  add constraint vendor_profiles_review_items_check
    check (cardinality(review_items) <= 30);

-- Same guard as before, with review_items locked too. A vendor cannot edit what an admin asked for.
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
     or new.guarantor_phone_last4 is distinct from old.guarantor_phone_last4
     or new.user_id is distinct from old.user_id then
    raise exception 'vendor_profile_locked' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- When a vendor sends the profile back for review, the old "what to fix" list is done with.
create or replace function public.vendor_profiles_review_items_reset()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status::text = 'pending_review' and old.status::text is distinct from 'pending_review' then
    new.review_items := '{}';
  end if;
  return new;
end;
$$;

drop trigger if exists vendor_profiles_review_items_reset on public.vendor_profiles;
create trigger vendor_profiles_review_items_reset
  before update on public.vendor_profiles
  for each row execute function public.vendor_profiles_review_items_reset();

-- ---------------------------------------------------------------------------
-- 2. The two old review functions let any admin approve with no checks. Remove them.
-- ---------------------------------------------------------------------------
drop function if exists public.admin_review_vendor(uuid, text, text, text, text);
drop function if exists public.admin_list_pending_vendors();

-- ---------------------------------------------------------------------------
-- 3. The review checklist. One row per item an admin has ticked. Un-ticking deletes the row.
--    Nobody reads or writes this table directly. The functions below do, as the admin.
-- ---------------------------------------------------------------------------
create table if not exists public.vendor_review_checks (
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  check_key text not null
    check (
      char_length(check_key) <= 120
      and (check_key ~ '^[a-z_]+$' or check_key ~ '^licence:[a-z0-9-]{1,60}/[a-z0-9-]{1,80}$')
    ),
  recorded_by uuid references auth.users (id) on delete set null,
  recorded_at timestamptz not null default timezone('utc', now()),
  note text check (note is null or char_length(note) <= 500),
  data jsonb not null default '{}'::jsonb,
  primary key (vendor_profile_id, check_key)
);

alter table public.vendor_review_checks enable row level security;
revoke all on public.vendor_review_checks from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Which checklist items this vendor needs, and which are still open.
--    Keys: id_matches_name, selfie_holds_id, passport_photo_present,
--    business_registration_matches (business), licence:<category>/<service> (regulated),
--    proof_of_address_matches, guarantor_reached, work_sample_reviewed (presence checks on).
--    Mirrors requiredReviewChecks() in packages/db/src/vendor-review.ts.
-- ---------------------------------------------------------------------------
create or replace function public.vendor_review_required_checks(p_vendor_profile_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.vendor_profiles;
  v_checks text[] := array['id_matches_name', 'selfie_holds_id', 'passport_photo_present']::text[];
  v_presence boolean := false;
  v_category text;
  v_service text;
  v_services jsonb;
  v_rule public.catalog_service_rules;
  v_key text;
begin
  if not (
    public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'])
    or coalesce(auth.role(), '') = 'service_role'
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select * into v_profile from public.vendor_profiles where id = p_vendor_profile_id;
  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  if v_profile.entity_type::text = 'business' then
    v_checks := v_checks || 'business_registration_matches'::text;
  end if;

  v_services := coalesce(v_profile.onboarding_data -> 'serviceSlugsByCategory', '{}'::jsonb);
  foreach v_category in array coalesce(v_profile.category_slugs, '{}') loop
    if jsonb_typeof(v_services -> v_category) is distinct from 'array' then
      continue;
    end if;
    for v_service in select jsonb_array_elements_text(v_services -> v_category) loop
      if public.presence_checks_required(v_category, v_service) then
        v_presence := true;
      end if;

      select * into v_rule
      from public.catalog_service_rules r
      where r.category_slug = v_category and r.service_slug = v_service;

      if found and v_rule.regulated then
        v_key := 'licence:' || v_category || '/' || v_service;
        if not (v_key = any (v_checks)) then
          v_checks := v_checks || v_key::text;
        end if;
      end if;
    end loop;
  end loop;

  if v_presence then
    v_checks := v_checks || 'proof_of_address_matches'::text;
    v_checks := v_checks || 'guarantor_reached'::text;
    v_checks := v_checks || 'work_sample_reviewed'::text;
  end if;

  return v_checks;
end;
$$;

create or replace function public.vendor_review_open_checks(p_vendor_profile_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_required text[];
begin
  v_required := public.vendor_review_required_checks(p_vendor_profile_id);
  return coalesce((
    select array_agg(k order by k)
    from unnest(v_required) as k
    where not exists (
      select 1 from public.vendor_review_checks c
      where c.vendor_profile_id = p_vendor_profile_id and c.check_key = k
    )
  ), '{}'::text[]);
end;
$$;

revoke all on function public.vendor_review_required_checks(uuid) from public, anon;
revoke all on function public.vendor_review_open_checks(uuid) from public, anon;
grant execute on function public.vendor_review_required_checks(uuid) to authenticated, service_role;
grant execute on function public.vendor_review_open_checks(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Tick or un-tick one checklist item. Super admin and operations only.
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_vendor_check(
  p_vendor_profile_id uuid,
  p_check_key text,
  p_done boolean,
  p_note text default null,
  p_data jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_call_date date;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select status::text into v_status from public.vendor_profiles where id = p_vendor_profile_id;
  if v_status is null then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;
  if v_status <> 'pending_review' then
    raise exception 'not_pending' using errcode = 'P0001';
  end if;

  if not (p_check_key = any (public.vendor_review_required_checks(p_vendor_profile_id))) then
    raise exception 'unknown_check' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'note_too_long' using errcode = '22023';
  end if;

  if p_done then
    if p_check_key = 'guarantor_reached' then
      begin
        v_call_date := (v_data ->> 'call_date')::date;
      exception when others then
        raise exception 'call_date_required' using errcode = '22023';
      end;
      if v_call_date is null or v_call_date > (timezone('utc', now()))::date then
        raise exception 'call_date_required' using errcode = '22023';
      end if;
      v_data := jsonb_build_object('call_date', v_call_date::text);
    elsif p_check_key like 'licence:%' then
      if char_length(btrim(coalesce(v_data ->> 'licence_number', ''))) not between 3 and 60 then
        raise exception 'licence_number_required' using errcode = '22023';
      end if;
      v_data := jsonb_build_object('licence_number', btrim(v_data ->> 'licence_number'));
    else
      v_data := '{}'::jsonb;
    end if;

    insert into public.vendor_review_checks (vendor_profile_id, check_key, recorded_by, recorded_at, note, data)
    values (p_vendor_profile_id, p_check_key, auth.uid(), timezone('utc', now()), v_note, v_data)
    on conflict (vendor_profile_id, check_key) do update
    set recorded_by = excluded.recorded_by,
        recorded_at = excluded.recorded_at,
        note = excluded.note,
        data = excluded.data;
  else
    delete from public.vendor_review_checks
    where vendor_profile_id = p_vendor_profile_id and check_key = p_check_key;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'vendor_review_check',
    'vendor_profiles',
    p_vendor_profile_id,
    jsonb_build_object('check', p_check_key, 'done', p_done)
  );
end;
$$;

revoke all on function public.admin_set_vendor_check(uuid, text, boolean, text, jsonb) from public, anon;
grant execute on function public.admin_set_vendor_check(uuid, text, boolean, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The queue. Real rows, with days waiting. Drafts are not shown.
--    read_only can see the list, but not the identity check result.
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_vendors(
  p_status text default null,
  p_entity_type text default null,
  p_category text default null,
  p_area text default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  display_name text,
  business_name text,
  entity_type text,
  status text,
  category_slugs text[],
  area_slugs text[],
  submitted_at timestamptz,
  days_waiting integer,
  identity_check_status text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sensitive boolean;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_sensitive := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);

  return query
  select
    p.id,
    p.display_name,
    p.business_name,
    p.entity_type::text,
    p.status::text,
    p.category_slugs,
    p.area_slugs,
    p.submitted_at,
    case
      when p.status::text = 'pending_review'
        then greatest(0, floor(extract(epoch from (timezone('utc', now()) - coalesce(p.review_requested_at, p.submitted_at))) / 86400))::integer
      when p.status::text = 'needs_info' and p.reviewed_at is not null
        then greatest(0, floor(extract(epoch from (timezone('utc', now()) - p.reviewed_at)) / 86400))::integer
      else null
    end,
    case when v_sensitive then p.identity_check_status else null end
  from public.vendor_profiles p
  where p.status::text <> 'draft'
    and (p_status is null or p_status = 'all' or p.status::text = p_status)
    and (p_entity_type is null or p_entity_type = 'all' or p.entity_type::text = p_entity_type)
    and (p_category is null or p_category = '' or p_category = any (p.category_slugs))
    and (p_area is null or p_area = '' or p_area = any (p.area_slugs))
  order by
    case when p.status::text = 'pending_review' then 0 else 1 end,
    case when p.status::text = 'pending_review' then coalesce(p.review_requested_at, p.submitted_at) end asc nulls last,
    p.updated_at desc
  limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;

revoke all on function public.admin_list_vendors(text, text, text, text, integer) from public, anon;
grant execute on function public.admin_list_vendors(text, text, text, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. One vendor, with everything the review screen shows, in one call.
--    Never returns the ID number, the guarantor phone, or the full account number.
--    read_only gets the profile only: no documents list, no identity check, no guarantor,
--    no checklist notes.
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
  v_setting_on boolean;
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
      'identity_check_enabled', coalesce(v_setting_on, false),
      'face_check_mode', v_setting_mode,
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
-- 8. Review actions. Every one checks the caller's role, checks the current status,
--    and writes an audit row with the admin, the action, before and after, and the reason.
--    Approve: super admin and operations, and only when nothing is missing.
--    Request info: super admin, operations and support.
--    Reject, suspend, unsuspend: super admin and operations.
--    Mirrors vendorActionAllowed() and the approve rules in packages/db/src/vendor-review.ts.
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

  -- The message goes to the vendor. It must not carry personal data.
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

    -- The tier follows the evidence. Everyone approved has passed the ID checks, so they get id.
    -- A registered business has also passed the registration check, so it can get business.
    -- trusted waits until there are completed jobs to point at.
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

    -- The vendor will change things, so the earlier ticks no longer stand.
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

-- ---------------------------------------------------------------------------
-- 9. Files and faces: super admin, operations and support only. read_only cannot list or open them.
--    Every list and every open writes an audit row (who looked at which file).
--    Bodies are the same as before. Only the role check changed.
-- ---------------------------------------------------------------------------
create or replace function public.admin_recent_document_view(p_path text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) and exists (
    select 1
    from public.audit_log a
    where a.action = 'vendor_document_viewed'
      and a.actor = auth.uid()::text
      and a.payload ->> 'path' = p_path
      and a.created_at > timezone('utc', now()) - interval '2 minutes'
  );
$$;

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
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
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

create or replace function public.admin_open_vendor_document(p_storage_path text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc public.vendor_documents;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select * into v_doc
  from public.vendor_documents
  where storage_path = p_storage_path and status <> 'pending_upload';

  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'vendor_document_viewed',
    'vendor_documents',
    v_doc.id,
    jsonb_build_object(
      'path', p_storage_path,
      'kind', v_doc.kind::text,
      'purpose', v_doc.capture_purpose,
      'vendor_profile_id', v_doc.vendor_profile_id,
      'expires_in_seconds', 300
    )
  );

  return jsonb_build_object('document_id', v_doc.id, 'expires_in_seconds', 300);
end;
$$;

revoke all on function public.admin_recent_document_view(text) from public, anon;
revoke all on function public.admin_list_vendor_documents(uuid) from public, anon;
revoke all on function public.admin_open_vendor_document(text) from public, anon;
grant execute on function public.admin_recent_document_view(text) to authenticated;
grant execute on function public.admin_list_vendor_documents(uuid) to authenticated;
grant execute on function public.admin_open_vendor_document(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Suspending a vendor blocks new leads at once. Only an approved vendor gets a lead.
--     Body is the same as before, with the status check added at the top.
-- ---------------------------------------------------------------------------
create or replace function public.create_vendor_lead(
  p_vendor_profile_id uuid,
  p_identity_id uuid,
  p_lead_ref text,
  p_payload jsonb default '{}'::jsonb,
  p_mission_id uuid default null,
  p_request_id uuid default null,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_status text;
begin
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = p_vendor_profile_id and vp.status::text = 'approved'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'vendor_not_approved');
  end if;

  if p_mission_id is not null then
    select id, status into v_id, v_status
    from public.vendor_leads
    where mission_id = p_mission_id
      and vendor_profile_id = p_vendor_profile_id;
    if v_id is not null then
      return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', true);
    end if;
  end if;

  insert into public.vendor_leads (
    mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at
  )
  values (
    p_mission_id,
    p_request_id,
    p_vendor_profile_id,
    p_identity_id,
    p_lead_ref,
    'pending_send',
    coalesce(p_payload, '{}'::jsonb),
    coalesce(p_expires_at, timezone('utc', now()) + interval '24 hours')
  )
  on conflict (lead_ref) do update
    set payload = excluded.payload,
        updated_at = timezone('utc', now())
  returning id, status into v_id, v_status;

  return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', false);
end;
$$;

revoke all on function public.create_vendor_lead(uuid, uuid, text, jsonb, uuid, uuid, timestamptz) from public;
grant execute on function public.create_vendor_lead(uuid, uuid, text, jsonb, uuid, uuid, timestamptz) to service_role;
