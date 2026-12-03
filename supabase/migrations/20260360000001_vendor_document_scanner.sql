-- Prompt 70, part 3: scanner support and a 2 MB file limit.
-- Down steps: supabase/rollbacks/20260360_vendor_document_scanner_down.sql

-- ---------------------------------------------------------------------------
-- 1. 2 MB limit for vendor documents (was 5 MB). Old rows are not re-checked.
-- ---------------------------------------------------------------------------
update storage.buckets
set file_size_limit = 2097152
where id = 'vendor-documents';

alter table public.vendor_documents
  drop constraint if exists vendor_documents_bytes_check,
  add constraint vendor_documents_bytes_check
    check (bytes > 0 and bytes <= 2097152) not valid;

-- ---------------------------------------------------------------------------
-- 2. Finish an upload. Same as before, with the 2 MB limit.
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
     or v_size > 2097152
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
      uploaded_at = timezone('utc', now()),
      scan_result = case
        when v_status = 'scan_not_configured'
          then jsonb_build_object('state', 'not_scanned', 'reason', 'scanner_not_set_up')
        else scan_result
      end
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
-- 3. Scanner worker: a file could not be scanned. It stays usable. A person reviews it.
--    scanned stays false. The reason is shown to admins.
-- ---------------------------------------------------------------------------
create or replace function public.record_vendor_document_not_scanned(
  p_document_id uuid,
  p_reason text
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
  if p_reason not in (
    'scanner_not_set_up', 'scanner_unreachable', 'scanner_timeout',
    'scanner_error', 'file_too_large', 'file_missing'
  ) then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  update public.vendor_documents
  set status = 'scan_not_configured',
      scanned = false,
      scan_result = jsonb_build_object(
        'state', 'not_scanned',
        'reason', p_reason,
        'at', timezone('utc', now())
      )
  where id = p_document_id
    and status in ('uploaded', 'scanning');

  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    'system',
    'vendor_document_not_scanned',
    'vendor_documents',
    p_document_id,
    jsonb_build_object('reason', p_reason)
  );
end;
$$;

revoke all on function public.record_vendor_document_not_scanned(uuid, text) from public, anon, authenticated;
grant execute on function public.record_vendor_document_not_scanned(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Admin: try the scan again for a file that was not scanned (for example after
--    the scanner was down). Needs a configured scanner.
-- ---------------------------------------------------------------------------
create or replace function public.request_vendor_document_rescan(p_document_id uuid)
returns text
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
  if not public.vendor_scanner_configured() then
    raise exception 'scanner_not_set_up' using errcode = 'P0001';
  end if;

  select * into v_doc
  from public.vendor_documents
  where id = p_document_id
  for update;

  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;
  if v_doc.status <> 'scan_not_configured' or v_doc.uploaded_at is null then
    return v_doc.status;
  end if;

  update public.vendor_documents
  set status = 'uploaded'
  where id = v_doc.id;

  perform public.enqueue_job(
    jsonb_build_object('type', 'scan_vendor_document', 'document_id', v_doc.id)
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'vendor_document_rescan_requested',
    'vendor_documents',
    v_doc.id,
    jsonb_build_object('kind', v_doc.kind::text)
  );

  return 'uploaded';
end;
$$;

revoke all on function public.request_vendor_document_rescan(uuid) from public, anon;
grant execute on function public.request_vendor_document_rescan(uuid) to authenticated;
