-- Down steps for 20260362000001_admin_vendor_review.sql.
-- Run by hand. Review ticks and "what to fix" lists are lost.
-- The old admin_review_vendor and admin_list_pending_vendors are NOT put back.
-- They let any admin approve with no checks. Do not bring them back.

drop function if exists public.admin_review_vendor(uuid, text, text, text, text, text[]);
drop function if exists public.admin_get_vendor(uuid);
drop function if exists public.admin_list_vendors(text, text, text, text, integer);
drop function if exists public.admin_set_vendor_check(uuid, text, boolean, text, jsonb);
drop function if exists public.vendor_review_open_checks(uuid);
drop function if exists public.vendor_review_required_checks(uuid);
drop table if exists public.vendor_review_checks;
drop trigger if exists vendor_profiles_review_items_reset on public.vendor_profiles;
drop function if exists public.vendor_profiles_review_items_reset();

-- Put the Prompt 71 guard back (no review_items).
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

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_review_items_check,
  drop column if exists review_items;

-- Document functions: any admin again.
create or replace function public.admin_recent_document_view(p_path text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() and exists (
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
  id uuid, kind text, file_name text, mime text, bytes integer, storage_path text,
  status text, scanned boolean, scan_result jsonb, expires_at timestamptz,
  created_at timestamptz, reviewed_outcome text, review_note text,
  service_ref text, requirement_key text, capture_purpose text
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
    d.scanned, d.scan_result, d.expires_at, d.created_at, d.reviewed_outcome, d.review_note,
    d.service_ref, d.requirement_key, d.capture_purpose
  from public.vendor_documents d
  where d.vendor_profile_id = p_vendor_profile_id and d.status <> 'pending_upload'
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
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_doc from public.vendor_documents
  where storage_path = p_storage_path and status <> 'pending_upload';
  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'vendor_document_viewed', 'vendor_documents', v_doc.id,
          jsonb_build_object('path', p_storage_path, 'kind', v_doc.kind::text, 'expires_in_seconds', 300));
  return jsonb_build_object('document_id', v_doc.id, 'expires_in_seconds', 300);
end;
$$;

-- Leads: no status check again.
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
  if p_mission_id is not null then
    select id, status into v_id, v_status
    from public.vendor_leads
    where mission_id = p_mission_id and vendor_profile_id = p_vendor_profile_id;
    if v_id is not null then
      return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', true);
    end if;
  end if;

  insert into public.vendor_leads (
    mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at
  )
  values (
    p_mission_id, p_request_id, p_vendor_profile_id, p_identity_id, p_lead_ref, 'pending_send',
    coalesce(p_payload, '{}'::jsonb),
    coalesce(p_expires_at, timezone('utc', now()) + interval '24 hours')
  )
  on conflict (lead_ref) do update
    set payload = excluded.payload, updated_at = timezone('utc', now())
  returning id, status into v_id, v_status;

  return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', false);
end;
$$;
