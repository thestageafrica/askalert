-- Site pages, site files, saved replies and message budgets: no anonymous writes. Catalogue, geo and settings writers: same grant rule.
-- Rollback: supabase/rollbacks/20261211000191_lockdown_content_writes.down.sql

do $lockdown$
declare
  r record;
  v_signed_in constant text[] := array[
  'admin_catalog_import_drafts',
  'admin_catalog_resolve_gap',
  'admin_catalog_rollback',
  'admin_catalog_save_draft',
  'admin_geo_rollback',
  'admin_geo_save_draft',
  'admin_set_agent_caps',
  'admin_set_agent_kill_switch',
  'admin_set_assist_enabled',
  'admin_set_inspection_policy',
  'admin_set_leads_live',
  'admin_set_moderator_cap',
  'admin_set_moderator_mode',
  'admin_set_unit_costs',
  'admin_set_viewing_rules',
  'admin_set_visit_photo_rule',
  'admin_sync_whatsapp_template',
  'admin_update_booking_policy',
  'report_catalog_surface',
  'set_app_setting',
  'set_presence_checks',
  'set_request_abuse_limits',
  'set_verification_setting',
  'set_whatsapp_first_contact_settings'
]::text[];
  v_anon constant text[] := array[
  'report_catalog_surface'
]::text[];
begin
  for r in
    select p.oid::regprocedure as sig, p.proname, has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname = any(array[
  'admin_catalog_import_drafts',
  'admin_catalog_resolve_gap',
  'admin_catalog_rollback',
  'admin_catalog_save_draft',
  'admin_geo_rollback',
  'admin_geo_save_draft',
  'admin_set_agent_caps',
  'admin_set_agent_kill_switch',
  'admin_set_assist_enabled',
  'admin_set_inspection_policy',
  'admin_set_leads_live',
  'admin_set_moderator_cap',
  'admin_set_moderator_mode',
  'admin_set_unit_costs',
  'admin_set_viewing_rules',
  'admin_set_visit_photo_rule',
  'admin_sync_whatsapp_template',
  'admin_update_booking_policy',
  'agent_circuit_breaker_record',
  'catalog_restructure_p62_down',
  'catalog_restructure_p62_up',
  'report_catalog_surface',
  'set_app_setting',
  'set_presence_checks',
  'set_request_abuse_limits',
  'set_verification_setting',
  'set_whatsapp_first_contact_settings',
  'upsert_catalog_gap'
]::text[])
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    if r.service then execute format('grant execute on function %s to service_role', r.sig); end if;
    if r.proname = any(v_signed_in) then execute format('grant execute on function %s to authenticated', r.sig); end if;
    if r.proname = any(v_anon) then execute format('grant execute on function %s to anon', r.sig); end if;
  end loop;
end
$lockdown$;

drop policy if exists site_pages_anon_write on public.site_pages;
drop policy if exists site_pages_admin_write on public.site_pages;
create policy site_pages_admin_write on public.site_pages for all to authenticated
  using (public.has_admin_role(array['admin_super', 'admin_operations']))
  with check (public.has_admin_role(array['admin_super', 'admin_operations']));
revoke insert, update, delete on public.site_pages from anon;

drop policy if exists saved_replies_anon_all on public.saved_replies;
drop policy if exists message_budgets_anon_all on public.message_budgets;
revoke all on public.saved_replies, public.message_budgets from anon, authenticated;

drop policy if exists site_assets_anon_write on storage.objects;
drop policy if exists site_assets_admin_write on storage.objects;
create policy site_assets_admin_write on storage.objects for all to authenticated
  using (bucket_id = 'site-assets' and public.has_admin_role(array['admin_super', 'admin_operations']))
  with check (bucket_id = 'site-assets' and public.has_admin_role(array['admin_super', 'admin_operations']));

notify pgrst, 'reload schema';
