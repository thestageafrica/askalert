-- PREFLIGHT for the pending migrations 555 to 563. READ-ONLY: one SELECT, it changes nothing.
-- Paste all of it in the Supabase SQL editor of the production project and run it BEFORE the push. Set the row limit to "No limit".
-- The result holds names and yes or no. No function text and no personal data.
--
-- EXPECTED FIRST LINE:  TOTAL: 236 yes, 0 no        Any "no": do not push. The rows with "no" come right under the first line.
--
--   matches   yes  the migration will do what it did in the test database
--             no   'state' another migration number than expected, or a file of this round is already recorded
--                  'part'  the text to change is not there: the push would stop at that migration
--                  'whole' the function differs from the test copy and the migration would replace or remove it: a hand edit would be lost
--                  'new function', 'table', 'column', 'policy', 'trigger', 'index', 'constraint', 'job', 'bucket', 'switch', 'setting':
--                          something of this name already exists. The migration would fail, or would leave the old one as it is
--                  'rule'  a check on a table that the migration replaces is not there
--                  'data'  an article has a category that the new list of categories does not have
--   same_as_test_copy  no, with matches yes: something else in it differs, but not the part that changes. Good to know.
--
-- The editor may warn about words such as update or delete: they are in the quoted search text, which is only compared.
-- Made from the migrations by comparing a test database at 554 with one at 563. Valid only while production is at migration 554.
-- After the migrations, run docs/PREFLIGHT_555_TO_563_AFTER.sql instead: this file then says "no" almost everywhere, which is right.
--
-- TO UNDO 555 to 563, newest first. Switch the new switches off, put the older apps, functions and Worker back, then run in the SQL editor:
--   1. supabase/rollbacks/20261211000563_popup_behaviour.down.sql
--   2. supabase/rollbacks/20261211000562_window_reminder.down.sql
--   3. supabase/rollbacks/20261211000561_staff_profile_and_push.down.sql
--   4. supabase/rollbacks/20261211000560_security_monitoring.down.sql
--   5. supabase/rollbacks/20261211000559_blog_manager_and_seo.down.sql
--   6. supabase/rollbacks/20261211000558_mail_fields_support_badge.down.sql
--   7. supabase/rollbacks/20261211000557_account_notices.down.sql
--   8. supabase/rollbacks/20261211000556_refund_status_words.down.sql
--   9. supabase/rollbacks/20261211000555_public_website.down.sql
-- Then tell Supabase that they are gone (this changes only its list of applied files):
--   pnpm exec supabase migration repair --status reverted 20261211000555 20261211000556 20261211000557 20261211000558 20261211000559 20261211000560 20261211000561 20261211000562 20261211000563
-- After that, this file says:  TOTAL: 235 yes, 1 no. The one "no" is the picture folder (bucket) staff-photos: the rollback leaves it, so that no photo is lost.
-- That "no" is harmless, the migration accepts a folder that is already there. Without the repair command, the two 'state' rows say "no" as well.
with expected (kind, mig, fn, src_md5, needles) as (values
  ('part', '557', 'public.account_tell(uuid,text,text,text)', '8abf3e8736', array[$p$  perform public.notify(p_user::text, v_mode, 'account.notice', jsonb_build_object('title', p_title, 'body', p_body), case v_mode when 'vendor' then '/vendor/account/' else '/app/account/' end, p_key);$p$]),
  ('part', '560', 'public.account_whatsapp_check(uuid)', '2a06110c5c', array[$p$  if not public.feature_on('account_enforcement') then return null; end if;$p$]),
  ('part', '557', 'public.admin_account_payouts(uuid,boolean,text)', '272c0ed5f8', array[$p$'{}', 'other', p_note, '', null, auth.uid());$p$]),
  ('part', '563', 'public.admin_announcement_act(uuid,text,text)', 'ace60cf36a', array[$p$    if 'bell' = any (a.kinds) then perform$p$]),
  ('part', '557', 'public.admin_decide_appeal(uuid,boolean,text,text)', '5bed72bbfa', array[$p$v_answer, 'appeal_done:' || a.id);$p$]),
  ('part', '558', 'public.admin_mail_send(jsonb)', 'f8467c10be', array[$p$  if (select count(*) from regexp_matches(p ->> 'body', '!\[', 'g')) > 1$p$, $p$is_test, starts_at, created_by, filled)$p$, $p$v_uid, a ->> 'who' = 'people') returning id into v_id;$p$, $p$'people', n, 'starts_at', v_start)$p$]),
  ('part', '557', 'public.admin_menu_counts()', '0f6ee4f431', array[$p$      '/users', (select count(*) from public.profiles p$p$]),
  ('part', '557', 'public.admin_page_opened(text)', '923b3e0dc8', array[$p$('/requests', '/bookings', '/users')$p$]),
  ('part', '561', 'public.admin_person_name(uuid)', '10b4427e52', array[$p$else coalesce((select$p$]),
  ('part', '559', 'public.admin_post_open(uuid)', '69d81ff49f', array[$p$v_as = 'super' or v.status = 'draft'$p$]),
  ('part', '559', 'public.admin_post_save(uuid,jsonb,boolean)', '1fbb958f98', array[$p$    if v_as = 'writer' and o.status <> 'draft' then$p$, $p$  if v.title = '' then v.title := 'Untitled'; end if;$p$, $p$  if v.category not in ('news', 'tips', 'vendor_stories', 'plug') then$p$, $p$  -- The address of a post that was ever out never changes: people have shared it.
  if o.published_at is null then$p$, $p$    while exists (select 1 from public.posts where slug = v.slug and id is distinct from p_id) loop$p$, $p$seo_title, seo_description, minutes, featured, pinned, author)$p$, $p$v.seo_title, v.seo_description, v.minutes, coalesce(v.featured, false)$p$, $p$seo_description = v.seo_description,$p$, $p$    if not p_auto then perform public.post_audit('post_saved'$p$]),
  ('part', '559', 'public.admin_posts(text,timestamp with time zone)', '4c42bba85b', array[$p$'writers_publish', public.post_writers_publish(),$p$, $p$'pinned', p.pinned, 'updated_at', p.updated_at,$p$, $p$(p_status is null or p.status = p_status)$p$]),
  ('part', '557', 'public.admin_release_verified_phone(uuid,text)', 'cddcd63496', array[$p$  return jsonb_build_object('released', true, 'id', v_active.id);$p$]),
  ('part', '563', 'public.admin_save_announcement(uuid,jsonb)', '058d4aae19', array[$p$v_size bigint;$p$, $p$  if v_image is not null then$p$, $p$starts_at, ends_at, created_by)$p$, $p$(nullif(p ->> 'ends_at', ''))::timestamptz, auth.uid())$p$, $p$ends_at = excluded.ends_at, status = 'draft',$p$, $p$'audience', public.audience_clean(p -> 'audience') - 'people'));$p$]),
  ('part', '557', 'public.admin_set_user_role_status(uuid,text,text,text)', '6790ed90ea', array[$p$'YYYY-MM-DD-HH24')$p$, $p$  if v_event_key is not null then$p$]),
  ('part', '557', 'public.admin_verify_club_business(uuid,boolean,integer,text)', 'f8f728b2d4', array[$p$          jsonb_build_object('verified', p_verified, 'max_units', p_max_units));$p$]),
  ('whole', '563', 'public.announcement_card(announcements,text)', '163adf4bd7', null::text[]),
  ('whole', '563', 'public.announcement_tap(uuid,text)', '20280c9cd8', null::text[]),
  ('part', '559', 'public.blog_cleanup()', '41c089b392', array[$p$  delete from public.post_previews where expires_at < now();$p$]),
  ('whole', '559', 'public.blog_list(text,integer)', '770d9d6f19', null::text[]),
  ('part', '559', 'public.blog_preview(text)', '89816fa5ed', array[$p$where p_key ~$p$]),
  ('part', '559', 'public.blog_sitemap()', '7216e69d19', array[$p$where p.status = 'published' and$p$]),
  ('part', '558', 'public.mail_claim(integer)', '8b0d2d641b', array[$p$'subject', m.subject, 'body', m.body, 'category', m.category,$p$]),
  ('whole', '563', 'public.my_announcements(text)', 'bee3ff04f9', null::text[]),
  ('part', '557', 'public.my_appeal_send(uuid,text,text[])', '8a27eef2aa', array[$p$p_audience => 'role', p_audience_role => 'admin_support');$p$]),
  ('whole', '561', 'public.my_staff_avatar()', '8f567ab92e', null::text[]),
  ('part', '560', 'public.ops_alert(text,text)', 'c26f0c37e2', array[$p$  perform public.ops_alert_note(p_queue, p_code);$p$]),
  ('part', '559', 'public.post_card(posts)', 'fe0a486bae', array[$p$'category', p.category,$p$]),
  ('part', '559', 'public.post_full(posts)', 'a242fd592a', array[$p$'updated_at', p.updated_at,$p$]),
  ('part', '556', 'public.refund_status_is_paid(text)', '7f586807cd', array[$p$'completed-preauth')$p$]),
  ('part', '560', 'public.request_create(text,uuid,uuid,uuid,jsonb,text)', 'ccdf66570e', array[$p$    raise exception 'channel_invalid' using errcode = '22023';
  end if;
$p$]),
  ('part', '560', 'public.request_second_step()', 'c31b084fd2', array[$p$  if not public.second_step_ok() then$p$]),
  ('part', '558', 'public.rich_text_problem(text,text)', '1fecbcca55', array[$p$if m[1] not in ('first_name', 'user_id') then$p$]),
  ('part', '561', 'public.set_my_staff_avatar(text)', 'c577dc3dce', array[$p$  if v_uid is null or not public.is_admin() then$p$, $p$position('/avatars/admin/' || v_uid::text || '/' in v_url) = 0 then$p$, $p$  update public.profiles set staff_avatar_url = v_url where id = v_uid;$p$]),
  ('part', '557', 'public.staff_set_active(uuid,uuid,boolean)', '9f0146b75c', array[$p$    'user_roles', p_user_id, '{}'::jsonb);$p$]),
  ('part', '557', 'public.staff_set_role(uuid,uuid,text)', 'e0867afbeb', array[$p$jsonb_build_object('from', v_old, 'to', p_role));$p$])
), objects (kind, mig, name, want) as (values
  ('table', '561', 'admin_push_devices', 'created_at endpoint failed_count id keys label last_success_at user_id'),
  ('table', '561', 'admin_push_outbox', 'audience audience_admin audience_role created_at id kind tag taken_at title url'),
  ('table', '563', 'announcement_shows', 'announcement_id closed_at last_at shows user_id'),
  ('table', '559', 'blog_categories', 'created_at name slug sort_order'),
  ('table', '559', 'index_pings', 'attempts claimed_at created_at id path'),
  ('table', '555', 'newsletter_subscribers', 'confirm_hash confirm_sent_at confirmed_at consented_at created_at email id source status unsubscribed_at'),
  ('table', '559', 'post_redirects', 'created_at from_slug post_id'),
  ('table', '560', 'security_allowlist', 'created_at created_by id label type value'),
  ('table', '560', 'security_blocklist', 'created_at created_by expires_at id lift_reason lifted_at lifted_by reason rule source told_at type value'),
  ('table', '560', 'security_events', 'at decided_at decided_by details device_hash group_key id ip kind last_at note severity staff status times user_id'),
  ('table', '560', 'security_marks', 'at id key rule who'),
  ('table', '560', 'security_rules', 'blocks by_people explains key minutes name position response severity threshold updated_at updated_by'),
  ('table', '560', 'security_seen_by', 'seen_at user_id'),
  ('table', '559', 'site_seo', 'analytics_id bing_verification description google_verification id indexnow_key pages share_image title_template updated_at updated_by'),
  ('table', '561', 'staff_settings', 'display_name job_title phone push_normal security_repeat security_sound security_volume tested_at updated_at user_id'),
  ('table', '555', 'website_settings', 'fab_delay fab_hide fab_message fab_motion fab_side fab_text facebook hero_message id instagram legal_name linkedin office_address opening_hours phone rc_number reply_time support_email tiktok updated_at updated_by whatsapp x youtube'),
  ('table', '562', 'whatsapp_window_reminders', 'created_at id identity_id minutes side stopped_at tapped_at user_id window_start'),
  ('table', '562', 'whatsapp_window_streaks', 'identity_id last_tap_inbound taps'),
  ('column', '563', 'announcements.pop_gap_minutes', ''),
  ('column', '563', 'announcements.pop_home', ''),
  ('column', '563', 'announcements.pop_priority', ''),
  ('column', '563', 'announcements.pop_stop', ''),
  ('column', '563', 'announcements.pop_times', ''),
  ('column', '563', 'announcements.pop_type', ''),
  ('column', '558', 'mails.fallbacks', ''),
  ('column', '559', 'posts.canonical', ''),
  ('column', '559', 'posts.noindex', ''),
  ('column', '559', 'posts.trashed_at', ''),
  ('column', '559', 'posts.trashed_by', ''),
  ('column', '559', 'posts.trashed_from', ''),
  ('policy', '561', 'public.admin_push_devices.admin_push_devices_service', ''),
  ('policy', '561', 'public.admin_push_outbox.admin_push_outbox_service', ''),
  ('policy', '563', 'public.announcement_shows.announcement_shows_service', ''),
  ('policy', '559', 'public.blog_categories.blog_categories_service', ''),
  ('policy', '559', 'public.index_pings.index_pings_service', ''),
  ('policy', '555', 'public.newsletter_subscribers.newsletter_subscribers_service', ''),
  ('policy', '555', 'public.newsletter_subscribers.newsletter_subscribers_staff_read', ''),
  ('policy', '559', 'public.post_redirects.post_redirects_service', ''),
  ('policy', '560', 'public.security_allowlist.security_allowlist_service', ''),
  ('policy', '560', 'public.security_blocklist.security_blocklist_service', ''),
  ('policy', '560', 'public.security_events.security_events_service', ''),
  ('policy', '560', 'public.security_marks.security_marks_service', ''),
  ('policy', '560', 'public.security_rules.security_rules_service', ''),
  ('policy', '560', 'public.security_seen_by.security_seen_by_service', ''),
  ('policy', '559', 'public.site_seo.site_seo_service', ''),
  ('policy', '561', 'public.staff_settings.staff_settings_service', ''),
  ('policy', '555', 'public.website_settings.website_settings_service', ''),
  ('policy', '562', 'public.whatsapp_window_reminders.whatsapp_window_reminders_service', ''),
  ('policy', '562', 'public.whatsapp_window_streaks.whatsapp_window_streaks_service', ''),
  ('policy', '561', 'storage.objects.staff_photo_add', ''),
  ('policy', '561', 'storage.objects.staff_photo_remove', ''),
  ('policy', '561', 'storage.objects.staff_photo_see', ''),
  ('trigger', '561', 'public.admin_notifications.admin_push_add', ''),
  ('trigger', '560', 'public.audit_log.security_watch', ''),
  ('trigger', '555', 'public.feature_switches.newsletter_switch_guard', ''),
  ('trigger', '560', 'public.login_codes.security_watch', ''),
  ('trigger', '560', 'public.phone_verification_codes.security_watch', ''),
  ('trigger', '559', 'public.posts.posts_index_ping', ''),
  ('trigger', '560', 'public.requests.security_watch', ''),
  ('trigger', '561', 'public.security_events.admin_push_add', ''),
  ('trigger', '560', 'public.staff_permissions.security_watch', ''),
  ('trigger', '560', 'public.trust_flags.security_watch', ''),
  ('trigger', '560', 'public.user_roles.security_watch', ''),
  ('index', '561', 'admin_push_devices_user_idx', ''),
  ('index', '561', 'admin_push_outbox_waiting_idx', ''),
  ('index', '563', 'announcement_shows_announcement_idx', ''),
  ('index', '559', 'blog_categories_name_idx', ''),
  ('index', '559', 'index_pings_path_idx', ''),
  ('index', '555', 'newsletter_subscribers_status_idx', ''),
  ('index', '559', 'post_redirects_post_idx', ''),
  ('index', '559', 'posts_category_idx', ''),
  ('index', '559', 'posts_trash_idx', ''),
  ('index', '560', 'security_blocklist_once', ''),
  ('index', '560', 'security_blocklist_value_idx', ''),
  ('index', '560', 'security_events_at_idx', ''),
  ('index', '560', 'security_events_group_idx', ''),
  ('index', '560', 'security_events_list_idx', ''),
  ('index', '560', 'security_marks_at_idx', ''),
  ('index', '560', 'security_marks_idx', ''),
  ('index', '562', 'whatsapp_window_reminders_day_idx', ''),
  ('constraint', '563', 'announcements.announcements_pop_check', ''),
  ('constraint', '563', 'announcements.announcements_pop_gap_minutes_check', ''),
  ('constraint', '563', 'announcements.announcements_pop_priority_check', ''),
  ('constraint', '563', 'announcements.announcements_pop_times_check', ''),
  ('constraint', '563', 'announcements.announcements_pop_type_check', ''),
  ('constraint', '558', 'mails.mails_fallbacks_check', ''),
  ('constraint', '559', 'posts.posts_canonical_check', ''),
  ('constraint', '559', 'posts.posts_category_fkey', ''),
  ('constraint', '559', 'posts.posts_trash_check', ''),
  ('job', '560', 'askalert-security-cleanup', '55 2 * * *'),
  ('job', '562', 'askalert-window-reminder', '*/5 * * * *'),
  ('bucket', '561', 'staff-photos', 'public 1048576'),
  ('switch', '561', 'admin_push_enabled', 'off'),
  ('switch', '555', 'buyer_banner_art', 'off'),
  ('switch', '555', 'contact_draft_banner', 'on'),
  ('switch', '555', 'floating_whatsapp_enabled', 'off'),
  ('switch', '555', 'install_prompt_enabled', 'off'),
  ('switch', '555', 'newsletter_enabled', 'off'),
  ('switch', '560', 'security_auto_block_enabled', 'off'),
  ('switch', '560', 'security_monitor_enabled', 'off'),
  ('switch', '559', 'site_analytics_enabled', 'off'),
  ('switch', '559', 'site_seo_enabled', 'off'),
  ('switch', '562', 'whatsapp_window_reminder_enabled', 'off'),
  ('app setting', '555', 'newsletter_mail_check', ''),
  ('app setting', '562', 'whatsapp_window_reminder', ''),
  ('price setting', '562', 'window_reminder_max', '')
), fresh (mig, fns) as (values
  ('555', 'admin_newsletter_subscribers(text,text,integer,integer,boolean) | admin_save_website_settings(jsonb) | admin_website_settings() | newsletter_service_only() | newsletter_switch_guard() | public_website() | service_newsletter_confirm(uuid,text) | service_newsletter_mail_checked(boolean,text[]) | service_newsletter_ready() | service_newsletter_subscribe(text,text,text) | service_newsletter_unsubscribe(uuid) | website_phone(text) | website_settings_json(website_settings)'),
  ('556', 'service_refund_saved_message(uuid)'),
  ('557', 'account_bells(uuid) | account_note(uuid,text,text,text) | staff_note(uuid,text,text,text,text)'),
  ('558', 'admin_mail_sample(jsonb,jsonb) | mail_fallbacks_clean(jsonb) | mail_field_names() | mail_fields(uuid,jsonb,boolean) | mail_leftover(text,text) | my_support_unread(text)'),
  ('559', 'admin_blog_category(text,text,text,text,text[]) | admin_posts_purge(uuid[]) | admin_posts_trash(uuid[]) | admin_posts_untrash(uuid[]) | admin_save_site_seo(jsonb) | admin_site_seo() | blog_category_name(text) | blog_list(text,integer,text) | blog_moved(text) | index_ping_claim(integer) | index_ping_done(bigint[]) | post_index_ping() | post_pick(uuid[]) | public_site_frame()'),
  ('560', 'admin_security_allow(text,text,text,bigint) | admin_security_bell() | admin_security_block(text,text,integer,text,bigint) | admin_security_decide(bigint[],text,text) | admin_security_disallow(uuid) | admin_security_events(text,text,text,integer) | admin_security_rule(text,integer,integer,text,text) | admin_security_seen() | admin_security_setup() | admin_security_stop_auto(text) | admin_security_unblock(uuid,text) | admin_set_security_access(uuid,boolean,text) | hook_before_user_created(jsonb) | security_admin_refused() | security_audit(text,text,uuid,jsonb) | security_block_auto(text,uuid,text,text) | security_blocked(text,text,uuid,text) | security_cleanup() | security_event_json(security_events) | security_ip() | security_ip_key(text) | security_is_blocked(text,text,uuid,text,boolean) | security_is_staff(uuid) | security_mark(text,text,text,uuid,text,text,jsonb) | security_note(text,text,text,text,uuid,jsonb) | security_only_super(uuid) | security_raise(text,text,uuid,text,text,jsonb,text) | security_reason(text) | security_staff(boolean) | security_staff_stopped() | security_watch()'),
  ('561', 'admin_push_add() | admin_push_claim(integer) | admin_push_devices_for(admin_push_outbox) | admin_push_remove(uuid) | admin_push_result(uuid,text) | admin_push_save(text,jsonb,text) | admin_push_test(uuid) | is_staff_person() | my_staff_settings() | save_my_staff_alerts(boolean,numeric,boolean,boolean) | save_my_staff_profile(text,text,text) | staff_devices(uuid,uuid) | staff_faces()'),
  ('562', 'admin_save_window_reminders(integer[],text) | admin_window_reminders() | whatsapp_window_reason(uuid,uuid) | whatsapp_window_remind() | whatsapp_window_reminder_tap(uuid,text) | whatsapp_window_span(integer)')
), rules (mig, name, def_md5) as (values
  ('557', 'admin_page_seen.admin_page_seen_page_check', '5e5d28ef2c'),
  ('559', 'posts.posts_category_check', '5ecd34628a'),
  ('559', 'posts.posts_status_check', '25cc642885'),
  ('560', 'staff_permissions.staff_permissions_permission_check', '3f8908519e')
), live as (
  select e.*, p.oid, md5(regexp_replace(p.prosrc, '\s+', '', 'g')) like e.src_md5 || '%' as same,
         case when p.oid is not null and e.needles is not null then pg_get_functiondef(p.oid) end as def
    from expected e left join pg_proc p on p.oid = to_regprocedure(e.fn)
), found as (
  select o.kind, o.mig, o.name, o.want, case o.kind
      when 'table' then exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') and c.relname = o.name)
      when 'column' then exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || split_part(o.name, '.', 1)) and a.attname = split_part(o.name, '.', 2) and not a.attisdropped)
      when 'policy' then exists (select 1 from pg_policies p where p.schemaname || '.' || p.tablename || '.' || p.policyname = o.name)
      when 'trigger' then exists (select 1 from pg_trigger t where t.tgrelid = to_regclass(split_part(o.name, '.', 1) || '.' || split_part(o.name, '.', 2)) and t.tgname = split_part(o.name, '.', 3))
      when 'index' then exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'i' and c.relname = o.name)
      when 'constraint' then exists (select 1 from pg_constraint k where k.conrelid = to_regclass('public.' || split_part(o.name, '.', 1)) and k.conname = split_part(o.name, '.', 2))
      when 'job' then exists (select 1 from cron.job j where j.jobname = o.name)
      when 'bucket' then exists (select 1 from storage.buckets b where b.id = o.name)
      when 'switch' then exists (select 1 from public.feature_switches s where s.key = o.name)
      when 'app setting' then exists (select 1 from public.app_settings s where s.key = o.name)
      when 'price setting' then exists (select 1 from public.price_settings s where s.key = o.name) end as there
    from objects o
), checked as (
  select 'state' as kind, '555' as mig, 'The newest migration in this database is 20261211000554' as name, (select max(version) from supabase_migrations.schema_migrations) = '20261211000554' as ok, null::boolean as same
  union all select 'state', '555', 'None of the nine files 555 to 563 is recorded as applied', not exists (select 1 from supabase_migrations.schema_migrations where version between '20261211000555' and '20261211000563'), null
  union all select 'data', '559', 'Every article has one of the four categories the new list starts with', not exists (select 1 from public.posts where category not in ('news', 'tips', 'vendor_stories', 'plug')), null
  union all select kind, mig, fn, oid is not null and case when needles is null then same else not exists (select 1 from unnest(needles) n where def !~ regexp_replace(regexp_replace(btrim(n, E' \t\r\n'), '([^\w\s])', '\\\1', 'g'), '\s+', '\\s+', 'g')) end, coalesce(same, false) from live
  union all select 'new function', f.mig, 'public.' || x, to_regprocedure('public.' || x) is null, null from fresh f, unnest(string_to_array(f.fns, ' | ')) x
  union all select 'rule', r.mig, r.name, k.oid is not null, coalesce(md5(regexp_replace(pg_get_constraintdef(k.oid), '\s+', '', 'g')) like r.def_md5 || '%', false)
    from rules r left join pg_constraint k on k.conrelid = to_regclass('public.' || split_part(r.name, '.', 1)) and k.conname = split_part(r.name, '.', 2)
  union all select kind, mig, name, not there, null from found
)
select check_name, matches, same_as_test_copy, kind, first_migration from (
  select 0 as o, 'TOTAL: ' || count(*) filter (where ok) || ' yes, ' || count(*) filter (where not ok) || ' no' as check_name,
         case when bool_and(ok) then 'yes' else 'no' end as matches, count(*) filter (where not same) || ' differ' as same_as_test_copy, null as kind, null as first_migration
    from checked
  union all
  select case when not ok then 1 when not same then 2 else 3 end, name, case when ok then 'yes' else 'no' end,
         case same when true then 'yes' when false then 'no' end, kind, mig
    from checked
) r order by o, first_migration, kind, check_name;
