-- Down steps for 20260361000001_vendor_verification_rules.sql.
-- Run by hand. Guarantor details and uploaded licence labels are lost.

-- Run 20260361_vendor_identity_check_inputs_down.sql first. It drops record_vendor_identity_check.
drop function if exists public.set_verification_setting(text, jsonb);
delete from public.app_settings
where key in ('verification.identity_check_enabled', 'verification.face_check_mode');

drop function if exists public.set_presence_checks(text, text, boolean);
drop function if exists public.presence_checks_required(text, text);
drop function if exists public.admin_reveal_guarantor_phone(uuid, text);
drop function if exists public.save_vendor_guarantor(text, text, text);

-- Put the Prompt 69 submit function back (profile fields only).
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
  select * into v_profile from public.vendor_profiles where user_id = auth.uid() for update;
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
  values (auth.uid()::text, 'vendor_submitted', 'vendor_profiles', v_profile.id,
          jsonb_build_object('entity_type', v_profile.entity_type::text));
  return jsonb_build_object('status', 'pending_review');
end;
$$;

drop function if exists public.vendor_requirements_met(uuid);
drop function if exists public.vendor_usable_documents(uuid);

drop function if exists public.admin_list_vendor_documents(uuid);
create or replace function public.admin_list_vendor_documents(p_vendor_profile_id uuid)
returns table (
  id uuid, kind text, file_name text, mime text, bytes integer, storage_path text,
  status text, scanned boolean, scan_result jsonb, expires_at timestamptz,
  created_at timestamptz, reviewed_outcome text, review_note text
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
  values (auth.uid()::text, 'vendor_documents_listed', 'vendor_documents', p_vendor_profile_id, '{}'::jsonb);
  return query
  select d.id, d.kind::text, d.file_name, d.mime, d.bytes, d.storage_path,
    case when d.status not in ('pending_upload', 'rejected')
          and d.expires_at is not null and d.expires_at < timezone('utc', now())
         then 'expired' else d.status end,
    d.scanned, d.scan_result, d.expires_at, d.created_at, d.reviewed_outcome, d.review_note
  from public.vendor_documents d
  where d.vendor_profile_id = p_vendor_profile_id and d.status <> 'pending_upload'
  order by d.created_at;
end;
$$;
revoke all on function public.admin_list_vendor_documents(uuid) from public, anon;
grant execute on function public.admin_list_vendor_documents(uuid) to authenticated;

drop table if exists public.catalog_service_rules;
drop table if exists public.catalog_category_rules;
drop table if exists private.vendor_guarantor_phones;
delete from private.app_keys where name = 'vendor_guarantor';
drop function if exists public.has_admin_role(text[]);

-- Put the Prompt 69 guard back.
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

drop index if exists public.vendor_documents_service_ref_idx;
alter table public.vendor_documents
  drop constraint if exists vendor_documents_service_ref_check,
  drop constraint if exists vendor_documents_requirement_key_check,
  drop constraint if exists vendor_documents_capture_purpose_check,
  drop constraint if exists vendor_documents_challenge_check,
  drop column if exists service_ref,
  drop column if exists requirement_key,
  drop column if exists capture_purpose,
  drop column if exists challenge;

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_rc_or_bn_check,
  drop constraint if exists vendor_profiles_guarantor_last4_check,
  drop constraint if exists vendor_profiles_identity_check_status_check,
  drop column if exists rc_or_bn_number,
  drop column if exists guarantor_name,
  drop column if exists guarantor_relationship,
  drop column if exists guarantor_phone_last4,
  drop column if exists identity_check_status;
