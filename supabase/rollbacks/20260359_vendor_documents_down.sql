-- Down steps for 20260359000001 and 20260359000002 (Prompt 70).
-- Not run by `supabase db push`. Run by hand, in one transaction, only if you must undo.
--
-- Postgres cannot drop enum values, so the nine new kinds stay in
-- public.vendor_document_kind. They are harmless when nothing writes them.
-- To remove them fully, recreate the type (see the end of this file).

begin;

-- 1. Map rows back to the old names.
update public.vendor_documents
set kind = (
  case kind::text
    when 'government_id' then 'id'
    when 'business_registration' then 'business_proof'
    when 'work_sample' then 'portfolio'
    else kind::text
  end
)::public.vendor_document_kind
where kind::text in ('government_id', 'business_registration', 'work_sample');

-- Kinds with no old name cannot be kept. Remove those rows first (files must be removed by API).
delete from public.vendor_documents
where kind::text in (
  'selfie_with_id', 'passport_photo', 'live_face', 'proof_of_address',
  'business_address_proof', 'guarantor_id'
);

-- 2. Functions.
drop function if exists public.cleanup_stale_vendor_documents();
drop function if exists public.vendor_document_approval_blockers(uuid);
drop function if exists public.admin_open_vendor_document(text);
drop function if exists public.admin_list_vendor_documents(uuid);
drop function if exists public.record_vendor_document_scan(uuid, text, jsonb);
drop function if exists public.complete_vendor_document_upload(uuid);

-- 3. Storage policies back to the first version (folder = user id).
drop policy if exists vendor_documents_storage_select on storage.objects;
drop policy if exists vendor_documents_storage_insert on storage.objects;
drop policy if exists vendor_documents_storage_delete on storage.objects;

create policy vendor_documents_storage_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'vendor-documents'
    and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text)
  );

create policy vendor_documents_storage_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'vendor-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy vendor_documents_storage_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'vendor-documents'
    and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text)
  );

drop function if exists public.admin_recent_document_view(text);
drop function if exists public.owns_vendor_folder(text);
drop function if exists public.can_write_vendor_file(text);
drop function if exists public.vendor_scanner_configured();

-- 4. Table policies back to the first version.
drop policy if exists vendor_documents_owner_select on public.vendor_documents;
drop policy if exists vendor_documents_owner_insert on public.vendor_documents;
drop policy if exists vendor_documents_owner_delete on public.vendor_documents;

create policy vendor_documents_owner_select on public.vendor_documents
  for select to authenticated
  using (owner_user_id = auth.uid() or public.is_admin());

create policy vendor_documents_owner_insert on public.vendor_documents
  for insert to authenticated
  with check (owner_user_id = auth.uid());

create policy vendor_documents_owner_delete on public.vendor_documents
  for delete to authenticated
  using (owner_user_id = auth.uid() or public.is_admin());

-- 5. Constraints, index and columns.
drop index if exists public.vendor_documents_profile_kind_idx;

alter table public.vendor_documents
  drop constraint if exists vendor_documents_status_check,
  drop constraint if exists vendor_documents_reviewed_outcome_check,
  drop constraint if exists vendor_documents_mime_check,
  drop constraint if exists vendor_documents_sha256_check,
  drop constraint if exists vendor_documents_scanned_needs_result,
  drop constraint if exists vendor_documents_storage_path_check,
  drop column if exists sha256,
  drop column if exists status,
  drop column if exists scan_result,
  drop column if exists expires_at,
  drop column if exists uploaded_at,
  drop column if exists reviewed_by,
  drop column if exists reviewed_at,
  drop column if exists reviewed_outcome,
  drop column if exists review_note;

commit;

-- To remove the nine new enum values completely (only when no rows use them):
--   alter type public.vendor_document_kind rename to vendor_document_kind_old;
--   create type public.vendor_document_kind as enum ('id', 'business_proof', 'licence', 'portfolio');
--   alter table public.vendor_documents
--     alter column kind type public.vendor_document_kind using kind::text::public.vendor_document_kind;
--   drop type public.vendor_document_kind_old;
