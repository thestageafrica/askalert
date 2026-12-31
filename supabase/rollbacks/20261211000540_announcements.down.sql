-- Undoes 20261211000540_announcements.sql.

select public.migration_patch('540', 'public.service_set_notification_pref(uuid,text,text,text,boolean)', array[
  $o$  if p_group = 'offers' and p_channel = 'email' then
    insert into public.notification_channel_prefs (user_id, mode, email_groups) select p_user_id, m, jsonb_build_object('offers', coalesce(p_on, false)) from unnest(array['buyer', 'vendor']) m
    on conflict (user_id, mode) do update set email_groups = public.notification_channel_prefs.email_groups || excluded.email_groups, updated_at = timezone('utc', now());
    return jsonb_build_object('ok', true);
  end if;
  insert into public.notification_channel_prefs (user_id, mode) values (p_user_id, p_mode)$o$, $n$  insert into public.notification_channel_prefs (user_id, mode) values (p_user_id, p_mode)$n$,
  $o$p_group not in ('quotes', 'booking', 'messages', 'reminders', 'offers')$o$, $n$p_group not in ('quotes', 'booking', 'messages', 'reminders')$n$]);
do $$
begin
  perform cron.unschedule('askalert-announcements');
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end;
$$;
drop policy if exists content_media_insert on storage.objects;
-- The bucket stays while it holds pictures: files are removed in the dashboard first, never by SQL.
delete from storage.buckets b where b.id = 'content-media' and not exists (select 1 from storage.objects o where o.bucket_id = 'content-media');
drop function if exists public.admin_save_announcement_settings(integer, integer, integer, text[], text);
drop function if exists public.admin_announcement_act(uuid, text, text);
drop function if exists public.admin_save_announcement(uuid, jsonb);
drop function if exists public.admin_announcements(text, integer);
drop function if exists public.admin_pick_people(text, text[]);
drop function if exists public.mask_email(text);
drop function if exists public.admin_audience_options();
drop function if exists public.admin_announcement_reach(jsonb, text);
drop function if exists public.audience_reach(jsonb, boolean);
drop function if exists public.announcement_log(text, uuid, jsonb);
drop function if exists public.announcement_staff(boolean);
drop function if exists public.announcement_leaving(uuid);
drop function if exists public.announcement_tap(uuid, text);
drop function if exists public.my_announcements(text);
drop function if exists public.announcement_card(public.announcements, text);
drop function if exists public.announcement_run();
drop function if exists public.announcement_may_whatsapp(public.announcements, uuid);
drop function if exists public.announcement_words(public.announcements, uuid);
drop function if exists public.announcement_bell(public.announcements, uuid, text);
drop function if exists public.announcement_url(public.announcements, text);
drop function if exists public.announcement_mode(uuid, jsonb);
drop function if exists public.set_my_offers(text, boolean);
drop function if exists public.my_offers();
drop function if exists public.accepts_offers_by_email(uuid);
drop function if exists public.accepts_offers_on_whatsapp(uuid);
drop function if exists public.whatsapp_window_is_open(uuid);
drop function if exists public.audience_has(uuid, jsonb);
drop function if exists public.audience_clean(jsonb);
drop function if exists public.announcement_known_site(text);
drop function if exists public.announcement_link_ok(text);
drop function if exists public.announcement_route(text, text);
drop function if exists public.can_upload_content(text);
drop table if exists public.announcement_people;
drop table if exists public.announcements;
delete from public.notifications where event_type = 'announcement';
delete from public.notification_templates where event_key = 'announcement';
delete from public.app_settings where key = 'announcements';
delete from public.feature_switches where key in ('announcements_enabled', 'announcements_whatsapp_promo');
