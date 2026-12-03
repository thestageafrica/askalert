-- Down steps for 20260360000001 (Prompt 70, scanner support and 2 MB limit).
-- Not run by `supabase db push`. Run by hand, in one transaction, only if you must undo.

begin;

drop function if exists public.request_vendor_document_rescan(uuid);
drop function if exists public.record_vendor_document_not_scanned(uuid, text);

-- Back to the 5 MB limit.
update storage.buckets
set file_size_limit = 5242880
where id = 'vendor-documents';

alter table public.vendor_documents
  drop constraint if exists vendor_documents_bytes_check,
  add constraint vendor_documents_bytes_check
    check (bytes > 0 and bytes <= 5242880);

-- Put back the first version of complete_vendor_document_upload() from
-- 20260359000002_vendor_documents_real.sql (5 MB limit, no scan_result on upload).
-- Re-run section 6 of that file after this block.

commit;
