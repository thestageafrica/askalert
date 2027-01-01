-- Takes 554 back. No row of the audit log is touched.
drop function if exists public.admin_audit_page(jsonb);
drop index if exists public.audit_log_people_idx;
notify pgrst, 'reload schema';
