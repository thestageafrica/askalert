-- =============================================================================
-- 310: a read-only admin changes nothing from the WhatsApp desk or the chats.
--
-- Most desk functions already refused. These did not: marking a thread read, saving a template's status,
-- and writing into an app chat they are not part of. The table rules also let any admin change threads,
-- canned replies, templates and read markers directly.
-- Down: supabase/rollbacks/20261211000310_read_only_desk_actions.down.sql
-- =============================================================================

do $$
declare
  r record;
  v_def text;
begin
  for r in
    select 'public.admin_whatsapp_mark_read(uuid, bigint)'::regprocedure::oid as oid, 'if not public.is_admin() then' as anchor, '' as extra
    union all
    select 'public.admin_sync_whatsapp_template(text, text, text, text, text)'::regprocedure::oid, 'if not public.is_admin() then', ''
    union all
    -- The body that writes the message; an admin who is in the chat as a buyer or vendor still sends as themselves.
    select p.oid, 'if p_sender_role is not null then',
           ' and (p_sender_role = ''system'' or not exists (select 1 from public.conversation_participants cp
         left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
        where cp.conversation_id = p_conversation_id and (cp.user_id = auth.uid() or vp.user_id = auth.uid())))'
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname like 'conversation\_send%'
       and p.prosrc like '%v_role := ''admin'';%'
  loop
    v_def := pg_get_functiondef(r.oid);
    continue when position('desk_role_check' in v_def) > 0;
    if position(r.anchor in v_def) = 0 then
      raise exception 'read_only_patch_failed: %', r.oid::regprocedure;
    end if;
    execute replace(v_def, r.anchor, format(
      '-- desk_role_check
  if public.is_admin() and not public.has_admin_role(array[''admin_super'', ''admin_operations'', ''admin_support''])%s then
    raise exception ''read_only'' using errcode = ''42501'';
  end if;
  %s', r.extra, r.anchor));
  end loop;
end $$;

alter policy threads_admin_update on public.threads
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']))
  with check (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']));
alter policy whatsapp_templates_admin_update on public.whatsapp_templates
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']))
  with check (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']));
alter policy canned_replies_admin_all on public.canned_replies
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']))
  with check (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']));
drop policy if exists canned_replies_admin_read on public.canned_replies;
create policy canned_replies_admin_read on public.canned_replies for select using (public.is_admin());
alter policy admin_thread_reads_own on public.admin_thread_reads
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) and admin_id = auth.uid())
  with check (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) and admin_id = auth.uid());
drop policy if exists admin_thread_reads_own_read on public.admin_thread_reads;
create policy admin_thread_reads_own_read on public.admin_thread_reads for select using (public.is_admin() and admin_id = auth.uid());
