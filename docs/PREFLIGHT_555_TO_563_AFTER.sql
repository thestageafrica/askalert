-- AFTER THE APPLY: the same checks for migrations 555 to 563, turned round. READ-ONLY: one SELECT, it changes nothing.
-- Paste all of it in the Supabase SQL editor of the production project and run it right AFTER the migrations, before any switch goes on.
-- Set the row limit to "No limit". The result holds names and yes or no. No function text and no personal data.
--
-- EXPECTED FIRST LINE:  TOTAL: 244 yes, 0 no        Any "no": stop, do not deploy the apps, and send the rows with "no".
--
--   matches   yes  it is there, as in the test database
--             no   'state'   a file of this round is missing
--                  'whole'   the function is missing or its text differs        'part'  the new text is not in it
--                  'rights'  signed-out or signed-in people may call other functions than planned; the names stand in the row
--                  'table'   it is missing, lacks a column, or its row level security is off
--                  'switch'  it is missing, or it is not as it was built: off, and contact_draft_banner on. Once you switch one on, its row says "no": that is right
--                  'job'     it is missing, not active, or runs at another time
--                  'gone'    the old version is still there
--                  'rule', 'data' and the other kinds: missing or different
--   same_as_test_copy  no, with matches yes: something else in it differs, but not the part that changed. Good to know.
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
-- Then run docs/PREFLIGHT_555_TO_563.sql, which says at its top what it must show. This file then says "no" almost everywhere, which is right.
with expected (kind, mig, fn, src_md5, needles) as (values
  ('part', '556', 'public.refund_status_is_paid(text)', 'bc9053256e', array[$p$'completed-preauth', 'successful')$p$]),
  ('part', '557', 'public.account_tell(uuid,text,text,text)', '8ed84de1d6', array[$p$  perform public.account_note(p_user, p_title, p_body, p_key);$p$]),
  ('part', '557', 'public.admin_account_payouts(uuid,boolean,text)', 'cd14c364a5', array[$p$'{}', 'other', p_note, '', null, auth.uid());
  perform public.account_note(p_user_id, case when p_open then 'Your payouts can go again' else 'Your payouts are waiting' end,
    case when p_open then 'AskAlert staff opened payouts on your account. They follow the usual steps.' else 'AskAlert staff set your payouts to wait while your account is checked. No amount changes.' end, 'account_payouts:' || gen_random_uuid());$p$]),
  ('part', '557', 'public.admin_decide_appeal(uuid,boolean,text,text)', 'd0c3c2e1be', array[$p$v_answer, 'appeal_done:' || a.id);
  perform public.staff_note(auth.uid(), 'You answered an appeal', case when p_overturn then 'You accepted it. The account works again and the person has your answer.' else 'You kept the decision. The person has your answer.' end,
    '/users/detail/?id=' || a.user_id, 'appeal_decided:' || a.id);$p$]),
  ('part', '557', 'public.admin_menu_counts()', '3976931d33', array[$p$      '/appeals', (select count(*) from public.account_appeals a where a.status = 'open' and a.created_at > coalesce((select s.seen_at from public.admin_page_seen s where s.user_id = auth.uid() and s.page = '/appeals'), '-infinity')),
      '/users', (select count(*) from public.profiles p$p$]),
  ('part', '557', 'public.admin_page_opened(text)', '1c04273a62', array[$p$('/requests', '/bookings', '/users', '/appeals')$p$]),
  ('part', '557', 'public.admin_release_verified_phone(uuid,text)', '70a7f20d64', array[$p$  perform public.account_note(p_user_id, 'Your WhatsApp number was taken off', 'AskAlert staff took the verified number off your account. Add your number again to get messages on WhatsApp.', 'phone_released:' || v_active.id);
  return jsonb_build_object('released', true, 'id', v_active.id);$p$]),
  ('part', '557', 'public.admin_set_user_role_status(uuid,text,text,text)', '7c024e09fa', array[$p$'YYYY-MM-DD-HH24-MI-SS')$p$, $p$  if p_status = 'pending' then
    perform public.account_note(p_user_id, 'Your ' || p_role || ' account is being checked', 'AskAlert staff are looking at it. We tell you here when it is done.', 'role_pending:' || gen_random_uuid());
  end if;
  if v_event_key is not null then$p$]),
  ('part', '557', 'public.admin_verify_club_business(uuid,boolean,integer,text)', 'f98018aa9e', array[$p$          jsonb_build_object('verified', p_verified, 'max_units', p_max_units));
  perform public.account_note(p_user_id, case when p_verified then 'Your business is verified' else 'Your business is no longer verified' end,
    case when p_verified then 'You can use the business limits in the Ivy Club now.' else 'The usual Ivy Club limits apply again. Contact support if you have a question.' end, 'club_business:' || gen_random_uuid());$p$]),
  ('part', '557', 'public.my_appeal_send(uuid,text,text[])', '7c06fa0c4e', array[$p$p_audience => 'role', p_audience_role => 'admin_support');
  perform public.notify_admins(p_type => 'system', p_title => 'A new appeal', p_body => 'Someone asked us to look again at an action on their account.', p_deep_link => '/appeals/',
    p_dedupe_key => 'appeal:' || v_id::text || ':super', p_audience => 'role', p_audience_role => 'admin_super');$p$]),
  ('part', '557', 'public.staff_set_active(uuid,uuid,boolean)', '7588ecf46f', array[$p$    'user_roles', p_user_id, '{}'::jsonb);
  if p_active then perform public.staff_note(p_user_id, 'Your staff account is open again', 'You can use the admin app as before.', '/', 'staff_active:' || gen_random_uuid()); end if;$p$]),
  ('part', '557', 'public.staff_set_role(uuid,uuid,text)', '74c758cbae', array[$p$jsonb_build_object('from', v_old, 'to', p_role));
  perform public.staff_note(p_user_id, 'Your staff role changed', 'You are now: ' || replace(replace(p_role, 'admin_', ''), '_', ' ') || '. Some pages may look different.', '/', 'staff_role:' || gen_random_uuid());$p$]),
  ('part', '558', 'public.admin_mail_send(jsonb)', '3765904005', array[$p$  if public.mail_leftover(p ->> 'subject', p ->> 'body') is not null then raise exception 'placeholder_left' using errcode = '22023'; end if;
  if (select count(*) from regexp_matches(p ->> 'body', '!\[', 'g')) > 1$p$, $p$is_test, starts_at, created_by, filled, fallbacks)$p$, $p$v_uid, a ->> 'who' = 'people', public.mail_fallbacks_clean(p -> 'fallbacks')) returning id into v_id;$p$, $p$'people', n, 'starts_at', v_start, 'fallbacks', public.mail_fallbacks_clean(p -> 'fallbacks'))$p$]),
  ('part', '558', 'public.mail_claim(integer)', '03f3449cf3', array[$p$'subject', m.subject, 'body', m.body, 'category', m.category, 'fields', public.mail_fields(t.user_id, m.fallbacks),$p$]),
  ('part', '558', 'public.rich_text_problem(text,text)', '721fe07a60', array[$p$if m[1] <> all (public.mail_field_names()) then$p$]),
  ('part', '559', 'public.admin_post_open(uuid)', 'eb5be79f2e', array[$p$v.status <> 'trashed' and (v_as = 'super' or v.status = 'draft')$p$]),
  ('part', '559', 'public.admin_post_save(uuid,jsonb,boolean)', 'cd0369f95d', array[$p$    if o.status = 'trashed' or (v_as = 'writer' and o.status <> 'draft') then$p$, $p$  v.canonical := btrim(coalesce(p ->> 'canonical', '')); v.noindex := coalesce((p ->> 'noindex')::boolean, false);
  if v.canonical <> '' and v.canonical !~ '^https://[^\s<>"]{4,250}$' then raise exception 'canonical_invalid' using errcode = '22023'; end if;
  if v.title = '' then v.title := 'Untitled'; end if;$p$, $p$  if not exists (select 1 from public.blog_categories where slug = v.category) then$p$, $p$  -- People have shared the address of a post that was out: only a super admin changes it, and the old one leads to the new one.
  if o.published_at is null or (v_as = 'super' and not p_auto and coalesce(nullif(btrim(p ->> 'slug'), ''), o.slug) <> o.slug) then$p$, $p$    while exists (select 1 from public.posts where slug = v.slug and id is distinct from p_id) or exists (select 1 from public.post_redirects where from_slug = v.slug and post_id is distinct from p_id) loop$p$, $p$seo_title, seo_description, canonical, noindex, minutes, featured, pinned, author)$p$, $p$v.seo_title, v.seo_description, v.canonical, v.noindex, v.minutes, coalesce(v.featured, false)$p$, $p$seo_description = v.seo_description, canonical = v.canonical, noindex = v.noindex,$p$, $p$    if o.published_at is not null and o.slug <> v.slug then
      delete from public.post_redirects where from_slug = v.slug;
      insert into public.post_redirects (from_slug, post_id) values (o.slug, p_id) on conflict (from_slug) do update set post_id = excluded.post_id, created_at = now();
      perform public.post_audit('post_moved', p_id, jsonb_build_object('title', v.title, 'from', o.slug, 'to', v.slug));
    end if;
    if not p_auto then perform public.post_audit('post_saved'$p$]),
  ('part', '559', 'public.admin_posts(text,timestamp with time zone)', '084bbf82ff', array[$p$'writers_publish', public.post_writers_publish(), 'trash_days', public.usage_setting('blog_trash_days', 30),
    'categories', (select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'posts', (select count(*) from public.posts p where p.category = c.slug)) order by c.sort_order, c.name) from public.blog_categories c),$p$, $p$'pinned', p.pinned, 'updated_at', p.updated_at, 'can_delete', v_as = 'super' or (p.status in ('draft', 'archived') and p.published_at is null), 'trashed_at', p.trashed_at,$p$, $p$(p.status = p_status or (p_status is null and p.status <> 'trashed'))$p$]),
  ('part', '559', 'public.blog_cleanup()', '0cb3306051', array[$p$  insert into public.audit_log (actor, action, table_name, record_id, payload) select 'system', 'post_deleted', 'posts', p.id, jsonb_build_object('title', p.title, 'slug', p.slug, 'reason', 'trash time over')
    from public.posts p where p.status = 'trashed' and p.trashed_at < now() - make_interval(days => public.usage_setting('blog_trash_days', 30));
  delete from public.posts where status = 'trashed' and trashed_at < now() - make_interval(days => public.usage_setting('blog_trash_days', 30));
  delete from public.post_previews where expires_at < now();$p$]),
  ('part', '559', 'public.blog_preview(text)', '4b3cedc654', array[$p$where p.status <> 'trashed' and p_key ~$p$]),
  ('part', '559', 'public.blog_sitemap()', 'f75a77a16d', array[$p$where p.status = 'published' and not p.noindex and p.canonical = '' and$p$]),
  ('part', '559', 'public.post_card(posts)', '2d3b73556e', array[$p$'category', p.category, 'category_name', public.blog_category_name(p.category),$p$]),
  ('part', '559', 'public.post_full(posts)', '52d1babada', array[$p$'updated_at', p.updated_at, 'canonical', p.canonical, 'noindex', p.noindex,$p$]),
  ('part', '560', 'public.account_whatsapp_check(uuid)', '63a39ba1d9', array[$p$  if exists (select 1 from public.security_blocklist where lifted_at is null) then
    declare w public.whatsapp_identities; v_new boolean := false;
    begin
      select * into w from public.whatsapp_identities where id = p_identity;
      if not public.security_is_staff(w.user_id) and public.security_is_blocked(null, null, w.user_id, w.phone_e164) then
        update public.security_blocklist set told_at = now() where lifted_at is null and told_at is null and (type = 'phone' and value = w.phone_e164 or type = 'user' and value = w.user_id::text);
        v_new := found;
        return jsonb_strip_nulls(jsonb_build_object('state', 'suspended', 'notice', case when v_new then 'We cannot take messages from this number right now. If this looks wrong, write to us on https://www.askalert.com/contact/.' end));
      end if;
    end;
  end if;
  if not public.feature_on('account_enforcement') then return null; end if;$p$]),
  ('part', '560', 'public.ops_alert(text,text)', 'efceb44834', array[$p$  perform public.ops_alert_note(p_queue, p_code);
  perform public.security_mark('error_spike', left(p_queue, 60), '', null, '', '', jsonb_build_object('where', left(p_queue, 60)));$p$]),
  ('part', '560', 'public.request_create(text,uuid,uuid,uuid,jsonb,text)', '3d3c8c0b36', array[$p$    raise exception 'channel_invalid' using errcode = '22023';
  end if;
  if p_channel in ('app', 'web') and not public.security_is_staff(p_buyer_user_id) and public.security_is_blocked(public.security_ip(), null, p_buyer_user_id, null) then
    raise exception 'blocked_for_now' using errcode = '42501';
  end if;
$p$]),
  ('part', '560', 'public.request_second_step()', '61a140901e', array[$p$  if public.security_staff_stopped() then
    raise sqlstate 'PT403' using message = 'account_blocked';
  end if;
  if not public.second_step_ok() then$p$]),
  ('part', '561', 'public.admin_person_name(uuid)', '084eca698d', array[$p$else coalesce((select nullif(s.display_name, '') from public.staff_settings s where s.user_id = p_id), (select$p$]),
  ('part', '561', 'public.set_my_staff_avatar(text)', '11b86c6232', array[$p$  if v_uid is null or not public.is_staff_person() then$p$, $p$position('/staff-photos/' || v_uid::text || '/' in v_url) = 0 then$p$, $p$  update public.profiles set staff_avatar_url = v_url where id = v_uid;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (v_uid::text, 'staff_photo_changed', 'profiles', v_uid, jsonb_build_object('change', case when v_url is null then 'removed' else 'new photo' end));$p$]),
  ('part', '563', 'public.admin_announcement_act(uuid,text,text)', 'dd9b16461f', array[$p$    delete from public.announcement_shows where user_id = auth.uid() and announcement_id = a.id;
    if 'bell' = any (a.kinds) then perform$p$]),
  ('part', '563', 'public.admin_save_announcement(uuid,jsonb)', '38f97259c8', array[$p$v_size bigint; v_pop boolean := p -> 'kinds' ? 'popup'; v_times integer; v_gap integer;$p$, $p$  if v_pop then
    if coalesce(p ->> 'pop_type', 'post') not in ('post', 'promo', 'update', 'event', 'security') or coalesce(p ->> 'pop_times', '0') !~ '^(\d|10)$' or coalesce(p ->> 'pop_priority', '0') !~ '^[0-2]$'
       or coalesce(p ->> 'pop_gap_minutes', '1440') !~ '^\d{2,5}$' or coalesce(p ->> 'pop_gap_minutes', '1440')::integer not between 15 and 43200 then raise exception 'popup_invalid' using errcode = '22023'; end if;
    v_times := (p ->> 'pop_times')::integer;
    v_gap := case when v_times is not null then coalesce((p ->> 'pop_gap_minutes')::integer, 1440) end;
  end if;
  if v_image is not null then$p$, $p$starts_at, ends_at, created_by, pop_type, pop_times, pop_gap_minutes, pop_stop, pop_home, pop_priority)$p$, $p$(nullif(p ->> 'ends_at', ''))::timestamptz, auth.uid(),
    case when v_pop then p ->> 'pop_type' end, v_times, v_gap, coalesce(v_pop and (p ->> 'pop_stop')::boolean, true), coalesce(v_pop and (p ->> 'pop_home')::boolean, false), case when v_pop then coalesce((p ->> 'pop_priority')::integer, 0) else 0 end)$p$, $p$ends_at = excluded.ends_at, pop_type = excluded.pop_type, pop_times = excluded.pop_times, pop_gap_minutes = excluded.pop_gap_minutes, pop_stop = excluded.pop_stop,
    pop_home = excluded.pop_home, pop_priority = excluded.pop_priority, status = 'draft',$p$, $p$'audience', public.audience_clean(p -> 'audience') - 'people', 'popup', case when v_pop then jsonb_build_object('times', v_times, 'gap_minutes', v_gap) end));$p$]),
  ('whole', '555', 'public.admin_newsletter_subscribers(text,text,integer,integer,boolean)', '37b70f3376', null::text[]),
  ('whole', '555', 'public.admin_save_website_settings(jsonb)', '19d16603d8', null::text[]),
  ('whole', '555', 'public.admin_website_settings()', '2d1bc7f652', null::text[]),
  ('whole', '555', 'public.newsletter_service_only()', '8751fe6acc', null::text[]),
  ('whole', '555', 'public.newsletter_switch_guard()', 'dad5d7fd79', null::text[]),
  ('whole', '555', 'public.public_website()', '03645ad4aa', null::text[]),
  ('whole', '555', 'public.service_newsletter_confirm(uuid,text)', '4cd64aaa94', null::text[]),
  ('whole', '555', 'public.service_newsletter_mail_checked(boolean,text[])', '596b3ee3fb', null::text[]),
  ('whole', '555', 'public.service_newsletter_ready()', '2165aea586', null::text[]),
  ('whole', '555', 'public.service_newsletter_subscribe(text,text,text)', 'f3999495d9', null::text[]),
  ('whole', '555', 'public.service_newsletter_unsubscribe(uuid)', 'fc6e3c47b8', null::text[]),
  ('whole', '555', 'public.website_phone(text)', '95e23a426d', null::text[]),
  ('whole', '555', 'public.website_settings_json(website_settings)', '545b050def', null::text[]),
  ('whole', '556', 'public.service_refund_saved_message(uuid)', '09eafd539e', null::text[]),
  ('whole', '557', 'public.account_bells(uuid)', '107f4918e4', null::text[]),
  ('whole', '557', 'public.account_note(uuid,text,text,text)', 'c08df8721c', null::text[]),
  ('whole', '557', 'public.staff_note(uuid,text,text,text,text)', '935be9c970', null::text[]),
  ('whole', '558', 'public.admin_mail_sample(jsonb,jsonb)', '71bd50d2da', null::text[]),
  ('whole', '558', 'public.mail_fallbacks_clean(jsonb)', '5496175d75', null::text[]),
  ('whole', '558', 'public.mail_field_names()', '1d4bd13de2', null::text[]),
  ('whole', '558', 'public.mail_fields(uuid,jsonb,boolean)', 'a32959f74b', null::text[]),
  ('whole', '558', 'public.mail_leftover(text,text)', '932fd0e540', null::text[]),
  ('whole', '558', 'public.my_support_unread(text)', 'ea6a921102', null::text[]),
  ('whole', '559', 'public.admin_blog_category(text,text,text,text,text[])', 'fef3f7596e', null::text[]),
  ('whole', '559', 'public.admin_posts_purge(uuid[])', '0b2aaf2e36', null::text[]),
  ('whole', '559', 'public.admin_posts_trash(uuid[])', '3f87e7d4c7', null::text[]),
  ('whole', '559', 'public.admin_posts_untrash(uuid[])', 'ee29d13e7c', null::text[]),
  ('whole', '559', 'public.admin_save_site_seo(jsonb)', '6aa3bae75c', null::text[]),
  ('whole', '559', 'public.admin_site_seo()', 'be65634802', null::text[]),
  ('whole', '559', 'public.blog_category_name(text)', 'b3e7cb9020', null::text[]),
  ('whole', '559', 'public.blog_list(text,integer,text)', '43d3785425', null::text[]),
  ('whole', '559', 'public.blog_moved(text)', 'de9d73f5bb', null::text[]),
  ('whole', '559', 'public.index_ping_claim(integer)', 'd04224a624', null::text[]),
  ('whole', '559', 'public.index_ping_done(bigint[])', '4c36898c9a', null::text[]),
  ('whole', '559', 'public.post_index_ping()', 'f502b4f57a', null::text[]),
  ('whole', '559', 'public.post_pick(uuid[])', '0c38af3c74', null::text[]),
  ('whole', '559', 'public.public_site_frame()', 'ade70c1094', null::text[]),
  ('whole', '560', 'public.admin_security_allow(text,text,text,bigint)', 'de403b4cb7', null::text[]),
  ('whole', '560', 'public.admin_security_bell()', '0b2a21e15e', null::text[]),
  ('whole', '560', 'public.admin_security_block(text,text,integer,text,bigint)', 'eef95883f2', null::text[]),
  ('whole', '560', 'public.admin_security_decide(bigint[],text,text)', '1d25d72cd5', null::text[]),
  ('whole', '560', 'public.admin_security_disallow(uuid)', '723a9514c6', null::text[]),
  ('whole', '560', 'public.admin_security_events(text,text,text,integer)', '6b01588340', null::text[]),
  ('whole', '560', 'public.admin_security_rule(text,integer,integer,text,text)', '265f912f2c', null::text[]),
  ('whole', '560', 'public.admin_security_seen()', 'a0df441ea4', null::text[]),
  ('whole', '560', 'public.admin_security_setup()', '67b512c7c9', null::text[]),
  ('whole', '560', 'public.admin_security_stop_auto(text)', '4eb7321950', null::text[]),
  ('whole', '560', 'public.admin_security_unblock(uuid,text)', '43b5221699', null::text[]),
  ('whole', '560', 'public.admin_set_security_access(uuid,boolean,text)', '52f2dc8262', null::text[]),
  ('whole', '560', 'public.hook_before_user_created(jsonb)', 'a29e3f47a4', null::text[]),
  ('whole', '560', 'public.security_admin_refused()', '1bc2157da0', null::text[]),
  ('whole', '560', 'public.security_audit(text,text,uuid,jsonb)', 'a571b141d4', null::text[]),
  ('whole', '560', 'public.security_block_auto(text,uuid,text,text)', '4c0f25b615', null::text[]),
  ('whole', '560', 'public.security_blocked(text,text,uuid,text)', 'dce0929bc8', null::text[]),
  ('whole', '560', 'public.security_cleanup()', 'd374683b69', null::text[]),
  ('whole', '560', 'public.security_event_json(security_events)', '136e93504c', null::text[]),
  ('whole', '560', 'public.security_ip()', '1b0730cbe9', null::text[]),
  ('whole', '560', 'public.security_ip_key(text)', 'e68a7ac6c0', null::text[]),
  ('whole', '560', 'public.security_is_blocked(text,text,uuid,text,boolean)', 'a573ca82a7', null::text[]),
  ('whole', '560', 'public.security_is_staff(uuid)', '851fe11887', null::text[]),
  ('whole', '560', 'public.security_mark(text,text,text,uuid,text,text,jsonb)', 'a2c9862097', null::text[]),
  ('whole', '560', 'public.security_note(text,text,text,text,uuid,jsonb)', 'bce5ef13d0', null::text[]),
  ('whole', '560', 'public.security_only_super(uuid)', '50f722530a', null::text[]),
  ('whole', '560', 'public.security_raise(text,text,uuid,text,text,jsonb,text)', 'f6bf693dc2', null::text[]),
  ('whole', '560', 'public.security_reason(text)', '3f8ef9d4df', null::text[]),
  ('whole', '560', 'public.security_staff(boolean)', '9f3da5d903', null::text[]),
  ('whole', '560', 'public.security_staff_stopped()', '42451558da', null::text[]),
  ('whole', '560', 'public.security_watch()', '4deb1ef5db', null::text[]),
  ('whole', '561', 'public.admin_push_add()', '4128ca1c68', null::text[]),
  ('whole', '561', 'public.admin_push_claim(integer)', '662c60dcef', null::text[]),
  ('whole', '561', 'public.admin_push_devices_for(admin_push_outbox)', 'f904da8689', null::text[]),
  ('whole', '561', 'public.admin_push_remove(uuid)', '95d110e0c4', null::text[]),
  ('whole', '561', 'public.admin_push_result(uuid,text)', '21b2069d53', null::text[]),
  ('whole', '561', 'public.admin_push_save(text,jsonb,text)', 'bc19cf03b3', null::text[]),
  ('whole', '561', 'public.admin_push_test(uuid)', '47e642ec3c', null::text[]),
  ('whole', '561', 'public.is_staff_person()', '1fa0ac4b37', null::text[]),
  ('whole', '561', 'public.my_staff_avatar()', '84a43a0220', null::text[]),
  ('whole', '561', 'public.my_staff_settings()', 'bf54e38162', null::text[]),
  ('whole', '561', 'public.save_my_staff_alerts(boolean,numeric,boolean,boolean)', 'b4ef86f53c', null::text[]),
  ('whole', '561', 'public.save_my_staff_profile(text,text,text)', '8e2fa2566d', null::text[]),
  ('whole', '561', 'public.staff_devices(uuid,uuid)', '2ef578b1c9', null::text[]),
  ('whole', '561', 'public.staff_faces()', 'a4028ed745', null::text[]),
  ('whole', '562', 'public.admin_save_window_reminders(integer[],text)', '25116f5100', null::text[]),
  ('whole', '562', 'public.admin_window_reminders()', '1d9da00361', null::text[]),
  ('whole', '562', 'public.whatsapp_window_reason(uuid,uuid)', '096cfd3a14', null::text[]),
  ('whole', '562', 'public.whatsapp_window_remind()', 'a88191ce2e', null::text[]),
  ('whole', '562', 'public.whatsapp_window_reminder_tap(uuid,text)', '177eac0c73', null::text[]),
  ('whole', '562', 'public.whatsapp_window_span(integer)', '604d0e193c', null::text[]),
  ('whole', '563', 'public.announcement_card(announcements,text)', '18ba1de026', null::text[]),
  ('whole', '563', 'public.announcement_tap(uuid,text)', 'bc25235afb', null::text[]),
  ('whole', '563', 'public.my_announcements(text)', '6740f2e1ae', null::text[])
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
), rights (mig, fns) as (values
  ('555', 'admin_newsletter_subscribers(text,text,integer,integer,boolean)=us | admin_save_website_settings(jsonb)=us | admin_website_settings()=us | newsletter_service_only()=s | newsletter_switch_guard()=s | public_website()=aus | service_newsletter_confirm(uuid,text)=s | service_newsletter_mail_checked(boolean,text[])=s | service_newsletter_ready()=s | service_newsletter_subscribe(text,text,text)=s | service_newsletter_unsubscribe(uuid)=s | website_phone(text)=s | website_settings_json(website_settings)=s'),
  ('556', 'service_refund_saved_message(uuid)=s'),
  ('557', 'account_bells(uuid)=s | account_note(uuid,text,text,text)=s | staff_note(uuid,text,text,text,text)=s'),
  ('558', 'admin_mail_sample(jsonb,jsonb)=us | mail_fallbacks_clean(jsonb)=s | mail_field_names()=s | mail_fields(uuid,jsonb,boolean)=s | mail_leftover(text,text)=s | my_support_unread(text)=us'),
  ('559', 'admin_blog_category(text,text,text,text,text[])=us | admin_posts_purge(uuid[])=us | admin_posts_trash(uuid[])=us | admin_posts_untrash(uuid[])=us | admin_save_site_seo(jsonb)=us | admin_site_seo()=us | blog_category_name(text)=s | blog_list(text,integer,text)=aus | blog_moved(text)=aus | index_ping_claim(integer)=s | index_ping_done(bigint[])=s | post_index_ping()=s | post_pick(uuid[])=s | public_site_frame()=aus'),
  ('560', 'admin_security_allow(text,text,text,bigint)=us | admin_security_bell()=us | admin_security_block(text,text,integer,text,bigint)=us | admin_security_decide(bigint[],text,text)=us | admin_security_disallow(uuid)=us | admin_security_events(text,text,text,integer)=us | admin_security_rule(text,integer,integer,text,text)=us | admin_security_seen()=us | admin_security_setup()=us | admin_security_stop_auto(text)=us | admin_security_unblock(uuid,text)=us | admin_set_security_access(uuid,boolean,text)=us | hook_before_user_created(jsonb)=s | security_admin_refused()=us | security_audit(text,text,uuid,jsonb)=s | security_block_auto(text,uuid,text,text)=s | security_blocked(text,text,uuid,text)=s | security_cleanup()=s | security_event_json(security_events)=s | security_ip()=s | security_ip_key(text)=s | security_is_blocked(text,text,uuid,text,boolean)=s | security_is_staff(uuid)=s | security_mark(text,text,text,uuid,text,text,jsonb)=s | security_note(text,text,text,text,uuid,jsonb)=s | security_only_super(uuid)=s | security_raise(text,text,uuid,text,text,jsonb,text)=s | security_reason(text)=s | security_staff(boolean)=s | security_staff_stopped()=s | security_watch()=s'),
  ('561', 'admin_push_add()=s | admin_push_claim(integer)=s | admin_push_devices_for(admin_push_outbox)=s | admin_push_remove(uuid)=us | admin_push_result(uuid,text)=s | admin_push_save(text,jsonb,text)=us | admin_push_test(uuid)=s | is_staff_person()=us | my_staff_settings()=us | save_my_staff_alerts(boolean,numeric,boolean,boolean)=us | save_my_staff_profile(text,text,text)=us | staff_devices(uuid,uuid)=s | staff_faces()=us'),
  ('562', 'admin_save_window_reminders(integer[],text)=us | admin_window_reminders()=us | whatsapp_window_reason(uuid,uuid)=s | whatsapp_window_remind()=s | whatsapp_window_reminder_tap(uuid,text)=s | whatsapp_window_span(integer)=s'),
  ('changed', 'account_tell(uuid,text,text,text)=s | account_whatsapp_check(uuid)=s | admin_account_payouts(uuid,boolean,text)=us | admin_announcement_act(uuid,text,text)=us | admin_decide_appeal(uuid,boolean,text,text)=us | admin_mail_send(jsonb)=us | admin_menu_counts()=us | admin_page_opened(text)=us | admin_person_name(uuid)=s | admin_post_open(uuid)=us | admin_post_save(uuid,jsonb,boolean)=us | admin_posts(text,timestamp with time zone)=us | admin_release_verified_phone(uuid,text)=us | admin_save_announcement(uuid,jsonb)=us | admin_set_user_role_status(uuid,text,text,text)=us | admin_verify_club_business(uuid,boolean,integer,text)=us | announcement_card(announcements,text)=s | announcement_tap(uuid,text)=us | blog_cleanup()=s | blog_preview(text)=aus | blog_sitemap()=aus | mail_claim(integer)=s | my_announcements(text)=us | my_appeal_send(uuid,text,text[])=us | my_staff_avatar()=us | ops_alert(text,text)=s | post_card(posts)=s | post_full(posts)=s | refund_status_is_paid(text)=s | request_create(text,uuid,uuid,uuid,jsonb,text)=s | request_second_step()=aus | rich_text_problem(text,text)=s | set_my_staff_avatar(text)=us | staff_set_active(uuid,uuid,boolean)=s | staff_set_role(uuid,uuid,text)=s')
), rules (mig, name, def_md5) as (values
  ('557', 'admin_page_seen.admin_page_seen_page_check', 'bbdef1098f'),
  ('559', 'posts.posts_status_check', '7e55662ced'),
  ('560', 'staff_permissions.staff_permissions_permission_check', 'f54d2ab800')
), live as (
  select e.*, p.oid, md5(regexp_replace(p.prosrc, '\s+', '', 'g')) like e.src_md5 || '%' as same,
         case when p.oid is not null and e.needles is not null then pg_get_functiondef(p.oid) end as def
    from expected e left join pg_proc p on p.oid = to_regprocedure(e.fn)
), found as (
  select o.kind, o.mig, o.name, o.want, case o.kind
      when 'table' then exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') and c.relname = o.name)
      when 'column' then exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || split_part(o.name, '.', 1)) and a.attname = split_part(o.name, '.', 2) and not a.attisdropped)
      when 'policy' then exists (select 1 from pg_policies p where p.schemaname || '.' || p.tablename || '.' || p.policyname = o.name)
      when 'trigger' then exists (select 1 from pg_trigger t where t.tgrelid = to_regclass(split_part(o.name, '.', 1) || '.' || split_part(o.name, '.', 2)) and t.tgname = split_part(o.name, '.', 3) and t.tgenabled <> 'D')
      when 'index' then exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'i' and c.relname = o.name)
      when 'constraint' then exists (select 1 from pg_constraint k where k.conrelid = to_regclass('public.' || split_part(o.name, '.', 1)) and k.conname = split_part(o.name, '.', 2))
      when 'job' then exists (select 1 from cron.job j where j.jobname = o.name and j.schedule = o.want and j.active)
      when 'bucket' then exists (select 1 from storage.buckets b where b.id = o.name and b.public and o.want = 'public ' || b.file_size_limit)
      when 'switch' then exists (select 1 from public.feature_switches s where s.key = o.name and s.enabled = (o.want = 'on'))
      when 'app setting' then exists (select 1 from public.app_settings s where s.key = o.name)
      when 'price setting' then exists (select 1 from public.price_settings s where s.key = o.name) end as there
    from objects o
), allowed as (
  select r.mig, split_part(x, '=', 1) as fn, split_part(x, '=', 2) as want,
         case when has_function_privilege('anon', to_regprocedure('public.' || split_part(x, '=', 1)), 'execute') then 'a' else '' end
         || case when has_function_privilege('authenticated', to_regprocedure('public.' || split_part(x, '=', 1)), 'execute') then 'u' else '' end
         || case when has_function_privilege('service_role', to_regprocedure('public.' || split_part(x, '=', 1)), 'execute') then 's' else '' end as has
    from rights r, unnest(string_to_array(r.fns, ' | ')) x
), checked as (
  select 'state' as kind, '555' as mig, 'All nine files 555 to 563 are recorded as applied' as name, (select count(*) from supabase_migrations.schema_migrations where version between '20261211000555' and '20261211000563') = 9 as ok, null::boolean as same
  union all select 'state', '563', 'The newest migration in this database is 20261211000563', (select max(version) from supabase_migrations.schema_migrations) = '20261211000563', null
  union all select kind, mig, fn, oid is not null and case when needles is null then same else not exists (select 1 from unnest(needles) n where def !~ regexp_replace(regexp_replace(btrim(n, E' \t\r\n'), '([^\w\s])', '\\\1', 'g'), '\s+', '\\s+', 'g')) end, coalesce(same, false) from live
  union all select 'rights', mig, 'Who may call the ' || count(*) || ' functions: as planned' || coalesce('. Not: ' || string_agg(fn, ', ') filter (where has is distinct from want), ''), bool_and(has is not distinct from want), null from allowed group by mig
  union all select 'gone', '559', 'The old public.blog_list(text,integer)', to_regprocedure('public.blog_list(text,integer)') is null, null
  union all select 'gone', '559', 'The old fixed list of categories on posts', not exists (select 1 from pg_constraint where conrelid = to_regclass('public.posts') and conname = 'posts_category_check'), null
  union all select 'rule', r.mig, r.name, k.oid is not null and md5(regexp_replace(pg_get_constraintdef(k.oid), '\s+', '', 'g')) like r.def_md5 || '%', null
    from rules r left join pg_constraint k on k.conrelid = to_regclass('public.' || split_part(r.name, '.', 1)) and k.conname = split_part(r.name, '.', 2)
  union all select kind, mig, name || case when kind = 'switch' then ' (' || want || ')' else '' end, there and (kind <> 'table' or (
      coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.' || name)), false)
      and not exists (select 1 from unnest(string_to_array(want, ' ')) w where not exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || name) and a.attname = w and not a.attisdropped)))), null from found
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
