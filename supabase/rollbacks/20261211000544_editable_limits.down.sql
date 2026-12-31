-- Undoes 20261211000544_editable_limits.sql.

select public.migration_patch('544', 'public.admin_posts(text,timestamptz)', array[
  $o$'writers_publish', public.post_writers_publish(), 'limits', jsonb_build_object('autosave_seconds', public.usage_setting('blog_autosave_seconds', 4), 'preview_days', public.usage_setting('blog_preview_days', 7), 'revisions', public.usage_setting('blog_revisions', 10)),$o$, $n$'writers_publish', public.post_writers_publish(),$n$]);
select public.migration_patch('544', 'public.admin_post_preview(uuid)', array[
  $o$'expires_at', now() + make_interval(days => v_days))$o$, $n$'expires_at', now() + interval '7 days')$n$,
  $o$'days', v_days))$o$, $n$'days', 7))$n$,
  $o$v.id, now() + make_interval(days => v_days), auth.uid())$o$, $n$v.id, now() + interval '7 days', auth.uid())$n$,
  $o$v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_days integer := public.usage_setting('blog_preview_days', 7);$o$, $n$v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');$n$]);
select public.migration_patch('544', 'public.admin_post_save(uuid,jsonb,boolean)', array[
  $o$order by saved_at desc, id offset public.usage_setting('blog_revisions', 10))$o$, $n$order by saved_at desc, id offset 10)$n$,
  $o$saved_at > now() - make_interval(mins => public.usage_setting('blog_revision_minutes', 10))$o$, $n$saved_at > now() - interval '10 minutes'$n$,
  $o$interval '1 hour') >= public.usage_setting('blog_drafts_per_hour', 30) then$o$, $n$interval '1 hour') >= 30 then$n$]);
select public.migration_patch('544', 'public.admin_trust_settings()', array[
  $o$'feature', feature, 'enabled', enabled, 'defaults', defaults)$o$, $n$'feature', feature, 'enabled', enabled)$n$]);
select public.migration_patch('544', 'public.trust_cleanup()', array[
  $o$since < now() - make_interval(days => public.usage_setting('trust_step_up_days', 7))$o$, $n$since < now() - interval '7 days'$n$]);
select public.migration_patch('544', 'public.trust_step_up_open(uuid)', array[
  $o$t.since > now() - make_interval(days => public.usage_setting('trust_step_up_days', 7))$o$, $n$t.since > now() - interval '7 days'$n$]);
select public.migration_patch('544', 'public.trust_apply(uuid)', array[
  $o$now() + make_interval(days => public.usage_setting('trust_suspend_days', 7)), null)$o$, $n$now() + interval '7 days', null)$n$,
  $o$now() + make_interval(days => public.usage_setting('trust_restrict_days', 1)), null)$o$, $n$now() + interval '1 day', null)$n$,
  $o$'sign_in', now() + make_interval(mins => public.usage_setting('trust_block_minutes', 60)), f.id)$o$, $n$'sign_in', now() + interval '1 hour', f.id)$n$]);
select public.migration_patch('544', 'public.trust_flag(text,text,uuid[],jsonb,integer,text)', array[
  $o$decided_at > now() - make_interval(days => public.usage_setting('trust_quiet_days', 30))$o$, $n$decided_at > now() - interval '30 days'$n$]);
select public.migration_patch('544', 'public.trust_days(text,integer)', array[
  $o$  select public.usage_setting('trust_' || p_key, p_default);$o$, $n$  select coalesce((select (value ->> p_key)::integer from public.app_settings where key = 'trust.retention'), p_default);$n$]);
select public.migration_patch('544', 'public.admin_account_view(uuid)', array[
  $o$'can_ban', v_super, 'restrict_days', public.usage_setting('support_restrict_days', 30), 'suspend_days', public.usage_setting('support_suspend_days', 7),$o$, $n$'can_ban', v_super,$n$]);
select public.migration_patch('544', 'public.account_staff_check(uuid,text,timestamptz)', array[
  $o$now() + make_interval(days => public.usage_setting('support_restrict_days', 30), hours => 1)$o$, $n$now() + interval '30 days 1 hour'$n$,
  $o$now() + make_interval(days => public.usage_setting('support_suspend_days', 7), hours => 1)$o$, $n$now() + interval '7 days 1 hour'$n$]);
select public.migration_patch('544', 'public.my_account_state()', array[
  $o$    'since', s.set_at, 'until', s.until, 'appeal_text', public.usage_setting('appeal_text_max', 1000), 'appeal_photos', public.usage_setting('appeal_photos_max', 3),$o$, $n$    'since', s.set_at, 'until', s.until,$n$]);
select public.migration_patch('544', 'public.my_appeal_send(uuid,text,text[])', array[
  $o$cardinality(v_photos) > public.usage_setting('appeal_photos_max', 3) then$o$, $n$cardinality(v_photos) > 3 then$n$,
  $o$not between 10 and public.usage_setting('appeal_text_max', 1000) then$o$, $n$not between 10 and 1000 then$n$]);
select public.migration_patch('544', 'public.admin_announcements(text,integer)', array[
  $o$'settings', (select value from public.app_settings where key = 'announcements') || jsonb_build_object('popup_days', public.usage_setting('announcement_popup_days', 3), 'approval_over', public.usage_setting('announcement_approval_over', 0),
      'whatsapp_days', public.usage_setting('announcement_whatsapp_days', 1), 'banner_days', public.usage_setting('announcement_banner_days', 7))$o$, $n$'settings', (select value from public.app_settings where key = 'announcements')$n$]);
select public.migration_patch('544', 'public.announcement_may_whatsapp(public.announcements,uuid)', array[
  $o$s.whatsapp_day > (now() at time zone 'Africa/Lagos')::date - public.usage_setting('announcement_whatsapp_days', 1))$o$, $n$s.whatsapp_day = (now() at time zone 'Africa/Lagos')::date)$n$]);
select public.migration_patch('544', 'public.admin_announcement_act(uuid,text,text)', array[
  $o$public.usage_setting('announcement_approval_over', 0)$o$, $n$coalesce((select (value ->> 'approval_over')::integer from public.app_settings where key = 'announcements'), 0)$n$,
  $o$v_until interval := make_interval(days => public.usage_setting('announcement_banner_days', 7));$o$, $n$v_until interval := interval '7 days';$n$]);
select public.migration_patch('544', 'public.my_announcements(text)', array[
  $o$public.usage_setting('announcement_popup_days', 3)$o$, $n$coalesce((select (value ->> 'popup_days')::integer from public.app_settings where key = 'announcements'), 3)$n$]);
select public.migration_patch('544', 'public.announcement_run()', array[
  $o$  v_batch := public.usage_setting('announcement_batch', 200);$o$, $n$  select least(greatest(coalesce((value ->> 'batch')::integer, 200), 10), 1000) into v_batch from public.app_settings where key = 'announcements';$n$]);
select public.migration_patch('544', 'public.mail_cleanup()', array[
  $o$created_at < now() - make_interval(months => public.usage_setting('mail_keep_months', 12))$o$, $n$created_at < now() - interval '12 months'$n$]);
select public.migration_patch('544', 'public.admin_mail_send(jsonb)', array[
  $o$if n > public.mail_setting('many_people', 20) and not$o$, $n$if n > 20 and not$n$]);
select public.migration_patch('544', 'public.admin_mail_home(text)', array[
  $o$'settings', (select value from public.app_settings where key = 'admin_mail') || jsonb_build_object('daily_cap', public.mail_setting('daily_cap', 40), 'staff_hour', public.mail_setting('staff_hour', 30), 'many_people', public.mail_setting('many_people', 20))$o$, $n$'settings', (select value from public.app_settings where key = 'admin_mail')$n$]);
select public.migration_patch('544', 'public.mail_setting(text,integer)', array[
  $o$  select case p_key when 'daily_cap' then least(public.usage_setting('mail_daily_cap', p_default), public.usage_setting('mail_provider_daily_limit', 100)) else public.usage_setting('mail_' || p_key, p_default) end;$o$, $n$  select coalesce((select (value ->> p_key)::integer from public.app_settings where key = 'admin_mail'), p_default);$n$]);
select public.migration_patch('544', 'public.price_record_change(text,text,text,text)', array[
  $o$perform public.notify_admins('system', case when exists (select 1 from public.price_settings where key = p_key and not on_pricing) then 'A setting was changed' else 'A price setting was changed' end,
      'Open it to see what changed and why.', 'price', p_key, case when exists (select 1 from public.price_settings where key = p_key and not on_pricing) then '/usage-costs/' else '/admin/pricing/' end,$o$, $n$perform public.notify_admins('system', 'A price setting was changed', 'Open Pricing to see what changed and why.',
      'price', p_key, '/admin/pricing/',$n$]);
select public.migration_patch('544', 'public.admin_save_usage_setting(text,integer,text)', array[
  $o$  if public.price_of('mail_daily_cap') > public.price_of('mail_provider_daily_limit') then
    raise exception 'over_provider_limit' using errcode = '22023';
  end if;
  if s.buckets is not null then$o$, $n$  if s.buckets is not null then$n$]);
select public.migration_patch('544', 'public.admin_get_usage_settings()', array[
  $o$'min', s.min_minor, 'max', s.max_minor, 'default', s.default_minor, 'help', s.help,$o$, $n$'min', s.min_minor, 'max', s.max_minor,$n$]);
-- The three older saving functions, and the numbers back where they were.
create function public.admin_save_trust_retention(p_raw_days integer, p_keep_months integer, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_raw_days not between 1 and 90 or p_keep_months not between 1 and 24 then raise exception 'days_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('trust.retention', jsonb_build_object('raw_days', p_raw_days, 'keep_months', p_keep_months)) on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'trust_retention_saved', 'app_settings', null, jsonb_build_object('raw_days', p_raw_days, 'keep_months', p_keep_months, 'reason', left(btrim(p_reason), 300)));
  return public.admin_trust_settings();
end;
$$;
create function public.admin_save_announcement_settings(p_popup_days integer, p_approval_over integer, p_batch integer, p_domains text[], p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_popup_days not between 1 and 90 or p_approval_over not between 0 and 1000000 or p_batch not between 10 and 1000 or cardinality(p_domains) > 30
     or exists (select 1 from unnest(p_domains) d where d !~ '^([a-z0-9-]+\.)+[a-z]{2,24}$') then raise exception 'settings_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('announcements', jsonb_build_object('popup_days', p_popup_days, 'approval_over', p_approval_over, 'batch', p_batch, 'domains', to_jsonb(p_domains)))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'announcement_settings', 'app_settings', null, jsonb_build_object('popup_days', p_popup_days, 'approval_over', p_approval_over, 'batch', p_batch, 'reason', left(btrim(p_reason), 300)));
  return jsonb_build_object('ok', true);
end;
$$;
create function public.admin_save_mail_settings(p_daily_cap integer, p_staff_hour integer, p_address text, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_daily_cap is null or p_daily_cap not between 0 and 50000 or p_staff_hour is null or p_staff_hour not between 1 and 500 or length(coalesce(p_address, '')) > 160 then raise exception 'settings_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('admin_mail', jsonb_build_object('daily_cap', p_daily_cap, 'staff_hour', p_staff_hour, 'address', btrim(coalesce(p_address, ''))))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'mail_settings', 'app_settings', null, jsonb_build_object('daily_cap', p_daily_cap, 'staff_hour', p_staff_hour, 'reason', left(btrim(p_reason), 300)));
  return jsonb_build_object('ok', true);
end;
$$;
do $$
declare f text;
begin
  foreach f in array array['admin_save_trust_retention(integer, integer, text)', 'admin_save_announcement_settings(integer, integer, integer, text[], text)', 'admin_save_mail_settings(integer, integer, text, text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end;
$$;
insert into public.app_settings (key, value) values
  ('admin_mail', jsonb_build_object('daily_cap', public.usage_setting('mail_daily_cap', 40), 'staff_hour', public.usage_setting('mail_staff_hour', 30))),
  ('announcements', jsonb_build_object('popup_days', public.usage_setting('announcement_popup_days', 3), 'approval_over', public.usage_setting('announcement_approval_over', 0), 'batch', public.usage_setting('announcement_batch', 200)))
on conflict (key) do update set value = public.app_settings.value || excluded.value;
insert into public.app_settings (key, value) select 'trust.retention', jsonb_build_object('raw_days', public.usage_setting('trust_raw_days', 30), 'keep_months', public.usage_setting('trust_keep_months', 12))
 where public.usage_setting('trust_raw_days', 30) <> 30 or public.usage_setting('trust_keep_months', 12) <> 12 on conflict (key) do nothing;
delete from public.price_settings where grp in ('mail', 'announcements', 'accounts', 'trust', 'blog', 'lists', 'refunds');
alter table public.price_settings drop column help, drop column default_minor;
alter table public.price_settings drop constraint price_settings_unit_check;
alter table public.price_settings add constraint price_settings_unit_check check (unit in ('naira', 'count', 'percent', 'mb', 'kb', 'seconds', 'minutes', 'hours', 'days', 'choice'));
-- "not valid": a longer appeal sent meanwhile stays.
alter table public.account_appeals drop constraint account_appeals_body_check, drop constraint account_appeals_photos_check;
alter table public.account_appeals add constraint account_appeals_body_check check (length(btrim(body)) between 10 and 1000) not valid, add constraint account_appeals_photos_check check (cardinality(photos) <= 3) not valid;
alter table public.trust_rules drop column defaults;
drop function if exists public.admin_reset_trust_rule(text, text);
drop function if exists public.admin_save_announcement_sites(text[], text);
drop function if exists public.admin_save_mail_address(text, text);
drop function if exists public.admin_reset_usage_setting(text, text);
notify pgrst, 'reload schema';
