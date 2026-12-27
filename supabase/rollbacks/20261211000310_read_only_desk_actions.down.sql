-- Rollback for 20261211000310_read_only_desk_actions.sql

do $$
declare
  r record;
begin
  for r in select p.oid from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.prosrc like '%-- desk_role_check%' loop
    execute regexp_replace(pg_get_functiondef(r.oid), '-- desk_role_check.*?end if;\s*', '');
  end loop;
end $$;

drop policy if exists canned_replies_admin_read on public.canned_replies;
drop policy if exists admin_thread_reads_own_read on public.admin_thread_reads;
alter policy threads_admin_update on public.threads using (public.is_admin()) with check (public.is_admin());
alter policy whatsapp_templates_admin_update on public.whatsapp_templates using (public.is_admin()) with check (public.is_admin());
alter policy canned_replies_admin_all on public.canned_replies using (public.is_admin()) with check (public.is_admin());
alter policy admin_thread_reads_own on public.admin_thread_reads
  using (public.is_admin() and admin_id = auth.uid()) with check (public.is_admin() and admin_id = auth.uid());
