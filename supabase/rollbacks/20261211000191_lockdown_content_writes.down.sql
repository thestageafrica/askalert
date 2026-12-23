-- Rollback of 20261211000191_lockdown_content_writes. This re-opens what the migration closed.

grant execute on function public.admin_catalog_import_drafts(jsonb) to authenticated;
revoke execute on function public.admin_catalog_import_drafts(jsonb) from anon;

grant execute on function public.admin_catalog_resolve_gap(uuid) to authenticated;
revoke execute on function public.admin_catalog_resolve_gap(uuid) from anon;

grant execute on function public.admin_catalog_rollback(integer,text) to authenticated;
revoke execute on function public.admin_catalog_rollback(integer,text) from anon;

grant execute on function public.admin_catalog_save_draft(jsonb) to authenticated;
revoke execute on function public.admin_catalog_save_draft(jsonb) from anon;

grant execute on function public.admin_geo_rollback(integer,text) to authenticated;
revoke execute on function public.admin_geo_rollback(integer,text) from anon;

grant execute on function public.admin_geo_save_draft(jsonb) to authenticated;
revoke execute on function public.admin_geo_save_draft(jsonb) from anon;

grant execute on function public.admin_set_agent_caps(jsonb,jsonb) to authenticated;
revoke execute on function public.admin_set_agent_caps(jsonb,jsonb) from anon;

grant execute on function public.admin_set_agent_kill_switch(boolean,uuid[]) to anon, authenticated;

grant execute on function public.admin_set_assist_enabled(boolean) to authenticated;
revoke execute on function public.admin_set_assist_enabled(boolean) from anon;

grant execute on function public.admin_set_inspection_policy(text,text,text,integer,integer,integer,jsonb) to authenticated;
revoke execute on function public.admin_set_inspection_policy(text,text,text,integer,integer,integer,jsonb) from anon;

grant execute on function public.admin_set_leads_live(boolean) to authenticated;
revoke execute on function public.admin_set_leads_live(boolean) from anon;

grant execute on function public.admin_set_moderator_cap(integer,integer) to authenticated;
revoke execute on function public.admin_set_moderator_cap(integer,integer) from anon;

grant execute on function public.admin_set_moderator_mode(text) to authenticated;
revoke execute on function public.admin_set_moderator_mode(text) from anon;

grant execute on function public.admin_set_unit_costs(jsonb) to anon, authenticated;

grant execute on function public.admin_set_viewing_rules(text,text,boolean,numeric,integer,text) to authenticated;
revoke execute on function public.admin_set_viewing_rules(text,text,boolean,numeric,integer,text) from anon;

grant execute on function public.admin_set_visit_photo_rule(text,text,text) to authenticated;
revoke execute on function public.admin_set_visit_photo_rule(text,text,text) from anon;

grant execute on function public.admin_sync_whatsapp_template(text,text,text,text,text) to anon, authenticated;

grant execute on function public.admin_update_booking_policy(jsonb,text) to authenticated;
revoke execute on function public.admin_update_booking_policy(jsonb,text) from anon;

grant execute on function public.agent_circuit_breaker_record(boolean) to anon, authenticated;

grant execute on function public.catalog_restructure_p62_down() to public, anon, authenticated;

grant execute on function public.catalog_restructure_p62_up() to public, anon, authenticated;

grant execute on function public.report_catalog_surface(text,integer,integer) to anon, authenticated;

grant execute on function public.set_app_setting(text,text) to public, anon, authenticated;

grant execute on function public.set_presence_checks(text,text,boolean) to authenticated;
revoke execute on function public.set_presence_checks(text,text,boolean) from anon;

grant execute on function public.set_request_abuse_limits(integer,integer) to authenticated;
revoke execute on function public.set_request_abuse_limits(integer,integer) from anon;

grant execute on function public.set_verification_setting(text,jsonb) to authenticated;
revoke execute on function public.set_verification_setting(text,jsonb) from anon;

grant execute on function public.set_whatsapp_first_contact_settings(integer,jsonb) to anon, authenticated;

grant execute on function public.upsert_catalog_gap(text,jsonb,text,uuid) to anon, authenticated;

drop policy if exists site_pages_admin_write on public.site_pages;
drop policy if exists site_assets_admin_write on storage.objects;

drop policy if exists site_pages_anon_write on public.site_pages;
create policy site_pages_anon_write on public.site_pages for all to anon, authenticated
  using (true)
  with check (true);

drop policy if exists saved_replies_anon_all on public.saved_replies;
create policy saved_replies_anon_all on public.saved_replies for all to anon
  using (true)
  with check (true);

drop policy if exists message_budgets_anon_all on public.message_budgets;
create policy message_budgets_anon_all on public.message_budgets for all to anon
  using (true)
  with check (true);

drop policy if exists site_assets_anon_write on storage.objects;
create policy site_assets_anon_write on storage.objects for all to anon, authenticated
  using ((bucket_id = 'site-assets'::text))
  with check ((bucket_id = 'site-assets'::text));

grant select,insert,update,delete on public.message_budgets to anon;

grant select,insert,update,delete on public.message_budgets to authenticated;

grant select,insert,update,delete on public.saved_replies to anon;

grant select,insert,update,delete on public.saved_replies to authenticated;

grant select,insert,update,delete on public.site_pages to anon;

grant select,insert,update,delete on public.site_pages to authenticated;

notify pgrst, 'reload schema';
