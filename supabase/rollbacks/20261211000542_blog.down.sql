-- Undoes 20261211000542_blog.sql.

select public.migration_patch('542', 'public.can_upload_content(text)', array[
  $o$'admin_content_writer'$o$, $n$'content_writer'$n$]);
select public.migration_patch('542', 'public.staff_list(uuid)', array[
  $o$'admin_support', 'admin_readonly', 'admin_content_writer'],$o$, $n$'admin_support', 'admin_readonly'],$n$,
  $o$'admin_support', 'admin_readonly', 'admin_content_writer')$o$, $n$'admin_support', 'admin_readonly')$n$]);
select public.migration_patch('542', 'public.staff_set_role(uuid, uuid, text)', array[
  $o$'admin_support', 'admin_readonly', 'admin_content_writer'],$o$, $n$'admin_support', 'admin_readonly'],$n$,
  $o$'admin_support', 'admin_readonly', 'admin_content_writer')$o$, $n$'admin_support', 'admin_readonly')$n$]);
select public.migration_patch('542', 'public.staff_set_active(uuid, uuid, boolean)', array[
  $o$'admin_support', 'admin_readonly', 'admin_content_writer')$o$, $n$'admin_support', 'admin_readonly')$n$]);
select public.migration_patch('542', 'public.staff_invitation_create(uuid, text, text, text, text)', array[
  $o$'admin_support', 'admin_readonly', 'admin_content_writer')$o$, $n$'admin_support', 'admin_readonly')$n$]);
do $$
begin
  perform cron.unschedule('askalert-blog-publish');
  perform cron.unschedule('askalert-blog-cleanup');
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end;
$$;
-- The content writer role goes away: its people lose staff access, and their posts go with the tables.
delete from public.admin_invitations where role = 'admin_content_writer';
delete from public.user_roles where role = 'admin_content_writer';
alter table public.user_roles drop constraint user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check check (role = any (array['buyer', 'vendor', 'admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']));
alter table public.admin_invitations drop constraint admin_invitations_role_check;
alter table public.admin_invitations add constraint admin_invitations_role_check check (role = any (array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']));
delete from public.app_settings where key = 'blog_writers_can_publish';
delete from public.feature_switches where key = 'blog_enabled';
drop function if exists public.blog_cleanup();
drop function if exists public.blog_publish_due();
drop function if exists public.my_blog_seen();
drop function if exists public.my_blog();
drop function if exists public.blog_view(text);
drop function if exists public.blog_preview(text);
drop function if exists public.blog_sitemap();
drop function if exists public.blog_post(text);
drop function if exists public.blog_list(text, integer);
drop function if exists public.post_full(public.posts);
drop function if exists public.post_out(public.posts);
drop function if exists public.post_card(public.posts);
drop function if exists public.admin_top_posts();
drop function if exists public.admin_save_blog_settings(boolean, text);
drop function if exists public.admin_post_preview(uuid);
drop function if exists public.admin_post_status(uuid, text, text, timestamptz);
drop function if exists public.admin_post_revision(uuid);
drop function if exists public.admin_post_save(uuid, jsonb, boolean);
drop function if exists public.admin_post_open(uuid);
drop function if exists public.admin_posts(text, timestamptz);
drop function if exists public.post_problem(public.posts);
drop function if exists public.post_audit(text, uuid, jsonb);
drop function if exists public.post_mine(uuid);
drop function if exists public.post_writers_publish();
drop function if exists public.post_desk();
drop table if exists public.blog_seen;
drop table if exists public.post_views;
drop table if exists public.post_previews;
drop table if exists public.post_revisions;
drop table if exists public.posts;
