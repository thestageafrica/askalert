-- Prompt 70, part 2: real vendor documents.
-- Alters public.vendor_documents and the private vendor-documents bucket. No second table.
-- Requires 20260359000001 (new enum values). Down steps: supabase/rollbacks/20260359_vendor_documents_down.sql

-- ---------------------------------------------------------------------------
-- 1. One set of kind names. Old rows move to the new names.
-- ---------------------------------------------------------------------------
update public.vendor_documents
set kind = (
  case kind::text
    when 'id' then 'government_id'
    when 'business_proof' then 'business_registration'
    when 'portfolio' then 'work_sample'
    else kind::text
  end
)::public.vendor_document_kind
where kind::text in ('id', 'business_proof', 'portfolio');

-- ---------------------------------------------------------------------------
-- 2. Columns
-- ---------------------------------------------------------------------------
alter table public.vendor_documents
  add column if not exists sha256 text,
  add column if not exists status text not null default 'pending_upload',
  add column if not exists scan_result jsonb,
  add column if not exists expires_at timestamptz,
  add column if not exists uploaded_at timestamptz,
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_outcome text,
  add column if not exists review_note text;

-- Files that exist before this migration were never scanned.
update public.vendor_documents
set status = 'scan_not_configured',
    scanned = false
where status = 'pending_upload';

alter table public.vendor_documents
  drop constraint if exists vendor_documents_status_check,
  add constraint vendor_documents_status_check
    check (status in (
      'pending_upload', 'uploaded', 'scanning', 'scan_not_configured',
      'clean', 'rejected', 'expired'
    )),
  drop constraint if exists vendor_documents_reviewed_outcome_check,
  add constraint vendor_documents_reviewed_outcome_check
    check (reviewed_outcome is null or reviewed_outcome in ('accepted', 'rejected', 'needs_new')),
  drop constraint if exists vendor_documents_mime_check,
  add constraint vendor_documents_mime_check
    check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  drop constraint if exists vendor_documents_sha256_check,
  add constraint vendor_documents_sha256_check
    check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  -- scanned = true only ever comes with a real scan result.
  drop constraint if exists vendor_documents_scanned_needs_result,
  add constraint vendor_documents_scanned_needs_result
    check (not scanned or (scan_result is not null and status in ('clean', 'rejected', 'expired'))),
  drop constraint if exists vendor_documents_storage_path_check,
  add constraint vendor_documents_storage_path_check
    check (storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z_]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$')
    not valid;

create index if not exists vendor_documents_profile_kind_idx
  on public.vendor_documents (vendor_profile_id, kind);

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------

-- A scanner counts as configured when app_runtime_config has a vendor_scanner_url.
create or replace function public.vendor_scanner_configured()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.app_runtime_config
    where key = 'vendor_scanner_url' and btrim(value) <> ''
  );
$$;

revoke all on function public.vendor_scanner_configured() from public, anon;
grant execute on function public.vendor_scanner_configured() to authenticated, service_role;

-- True when the signed-in user may write this object path. Path: <vendor_profile_id>/<kind>/<uuid>.<ext>
create or replace function public.can_write_vendor_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z_]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$'
    and exists (
      select 1
      from public.vendor_profiles vp
      where vp.id::text = split_part(p_name, '/', 1)
        and vp.user_id = auth.uid()
        and (
          vp.status::text in ('draft', 'needs_info', 'rejected')
          or split_part(p_name, '/', 2) = 'live_face'
        )
    );
$$;

create or replace function public.owns_vendor_folder(p_folder text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.vendor_profiles vp
    where vp.id::text = p_folder and vp.user_id = auth.uid()
  );
$$;

-- True when this admin opened this file through admin_open_vendor_document in the last 2 minutes.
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

revoke all on function public.can_write_vendor_file(text) from public, anon;
revoke all on function public.owns_vendor_folder(text) from public, anon;
revoke all on function public.admin_recent_document_view(text) from public, anon;
grant execute on function public.can_write_vendor_file(text) to authenticated;
grant execute on function public.owns_vendor_folder(text) to authenticated;
grant execute on function public.admin_recent_document_view(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Table policies: the vendor reads and writes their own rows only.
--    Admins read through audited functions below.
-- ---------------------------------------------------------------------------
drop policy if exists vendor_documents_owner_select on public.vendor_documents;
drop policy if exists vendor_documents_owner_insert on public.vendor_documents;
drop policy if exists vendor_documents_owner_delete on public.vendor_documents;

create policy vendor_documents_owner_select on public.vendor_documents
  for select to authenticated
  using (owner_user_id = auth.uid());

create policy vendor_documents_owner_insert on public.vendor_documents
  for insert to authenticated
  with check (
    owner_user_id = auth.uid()
    and status = 'pending_upload'
    and scanned = false
    and scan_result is null
    and reviewed_by is null
    and reviewed_at is null
    and reviewed_outcome is null
    and review_note is null
    and split_part(storage_path, '/', 1) = vendor_profile_id::text
    and split_part(storage_path, '/', 2) = kind::text
    and public.can_write_vendor_file(storage_path)
  );

create policy vendor_documents_owner_delete on public.vendor_documents
  for delete to authenticated
  using (
    owner_user_id = auth.uid()
    and exists (
      select 1
      from public.vendor_profiles vp
      where vp.id = vendor_profile_id
        and vp.user_id = auth.uid()
        and (vp.status::text in ('draft', 'needs_info', 'rejected') or kind::text = 'live_face')
    )
  );

-- No update grant: status, scan and review fields change only inside the functions below.
revoke update on public.vendor_documents from authenticated;

-- ---------------------------------------------------------------------------
-- 5. Storage policies for the private vendor-documents bucket.
-- ---------------------------------------------------------------------------
drop policy if exists vendor_documents_storage_select on storage.objects;
drop policy if exists vendor_documents_storage_insert on storage.objects;
drop policy if exists vendor_documents_storage_delete on storage.objects;

create policy vendor_documents_storage_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'vendor-documents'
    and (
      public.owns_vendor_folder((storage.foldername(name))[1])
      or public.admin_recent_document_view(name)
    )
  );

create policy vendor_documents_storage_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'vendor-documents'
    and public.can_write_vendor_file(name)
  );

create policy vendor_documents_storage_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'vendor-documents'
    and public.can_write_vendor_file(name)
  );

-- ---------------------------------------------------------------------------
-- 6. Vendor: finish an upload. Checks the file is really there, then sets the status.
-- ---------------------------------------------------------------------------
create or replace function public.complete_vendor_document_upload(p_document_id uuid)
returns text
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_doc public.vendor_documents;
  v_object storage.objects;
  v_size bigint;
  v_status text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  select * into v_doc
  from public.vendor_documents
  where id = p_document_id and owner_user_id = auth.uid()
  for update;

  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;

  if v_doc.status <> 'pending_upload' then
    return v_doc.status;
  end if;

  select * into v_object
  from storage.objects
  where bucket_id = 'vendor-documents' and name = v_doc.storage_path;

  if not found then
    raise exception 'file_missing' using errcode = 'P0001';
  end if;

  v_size := coalesce((v_object.metadata ->> 'size')::bigint, 0);
  if v_size < 1
     or v_size > 5242880
     or coalesce(v_object.metadata ->> 'mimetype', '') not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then
    raise exception 'file_rejected' using errcode = 'P0001';
  end if;

  if public.vendor_scanner_configured() then
    v_status := 'uploaded';
  else
    v_status := 'scan_not_configured';
  end if;

  update public.vendor_documents
  set status = v_status,
      uploaded_at = timezone('utc', now())
  where id = v_doc.id;

  if v_status = 'uploaded' then
    perform public.enqueue_job(
      jsonb_build_object('type', 'scan_vendor_document', 'document_id', v_doc.id)
    );
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'vendor_document_uploaded',
    'vendor_documents',
    v_doc.id,
    jsonb_build_object('kind', v_doc.kind::text, 'status', v_status)
  );

  return v_status;
end;
$$;

revoke all on function public.complete_vendor_document_upload(uuid) from public, anon;
grant execute on function public.complete_vendor_document_upload(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Scanner worker: the only way scanned becomes true.
-- ---------------------------------------------------------------------------
create or replace function public.record_vendor_document_scan(
  p_document_id uuid,
  p_outcome text,
  p_detail jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_outcome not in ('scanning', 'clean', 'rejected') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if p_outcome in ('clean', 'rejected') and p_detail is null then
    raise exception 'scan_result_required' using errcode = '22023';
  end if;

  update public.vendor_documents
  set status = p_outcome,
      scanned = p_outcome in ('clean', 'rejected'),
      scan_result = case when p_outcome = 'scanning' then scan_result else p_detail end
  where id = p_document_id
    and status in ('uploaded', 'scanning');

  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.record_vendor_document_scan(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_vendor_document_scan(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Admin: list and open files. Every call writes an audit row.
-- ---------------------------------------------------------------------------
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
  review_note text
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
    d.review_note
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
  if not public.is_admin() then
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
    jsonb_build_object('path', p_storage_path, 'kind', v_doc.kind::text, 'expires_in_seconds', 300)
  );

  return jsonb_build_object('document_id', v_doc.id, 'expires_in_seconds', 300);
end;
$$;

revoke all on function public.admin_list_vendor_documents(uuid) from public, anon;
revoke all on function public.admin_open_vendor_document(text) from public, anon;
grant execute on function public.admin_list_vendor_documents(uuid) to authenticated;
grant execute on function public.admin_open_vendor_document(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Approve gate: files that block an approval. Prompt 72 calls this before it approves.
-- ---------------------------------------------------------------------------
create or replace function public.vendor_document_approval_blockers(p_vendor_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_configured boolean := public.vendor_scanner_configured();
  v_result jsonb;
begin
  if not (public.is_admin() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'document_id', d.id,
    'kind', d.kind::text,
    'reason', case
      when d.status = 'rejected' then 'rejected'
      when d.status = 'expired'
        or (d.expires_at is not null and d.expires_at < timezone('utc', now())) then 'expired'
      else 'scanning'
    end
  ) order by d.created_at), '[]'::jsonb)
  into v_result
  from public.vendor_documents d
  where d.vendor_profile_id = p_vendor_profile_id
    and d.status <> 'pending_upload'
    and (
      d.status in ('rejected', 'scanning', 'expired')
      or (d.status = 'uploaded' and v_configured)
      or (d.expires_at is not null and d.expires_at < timezone('utc', now()))
    );

  return v_result;
end;
$$;

revoke all on function public.vendor_document_approval_blockers(uuid) from public, anon;
grant execute on function public.vendor_document_approval_blockers(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. Clean up rows that never finished uploading (a day old).
-- ---------------------------------------------------------------------------
create or replace function public.cleanup_stale_vendor_documents()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  delete from public.vendor_documents
  where status = 'pending_upload'
    and created_at < timezone('utc', now()) - interval '1 day';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.cleanup_stale_vendor_documents() from public, anon, authenticated;
grant execute on function public.cleanup_stale_vendor_documents() to service_role;
