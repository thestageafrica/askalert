delete from public.whatsapp_templates where name = 'askalert_security_notice' and status = 'draft';
drop function if exists public.admin_set_account_freeze(uuid, boolean, text);
drop function if exists public.admin_account_security(uuid);
notify pgrst, 'reload schema';
