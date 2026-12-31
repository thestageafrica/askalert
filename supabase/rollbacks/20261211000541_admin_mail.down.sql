-- Undoes 20261211000541_admin_mail.sql.

do $$
begin
  perform cron.unschedule('askalert-mail-cleanup');
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end;
$$;
drop function if exists public.mail_cleanup();
drop function if exists public.mail_checked(uuid, text);
drop function if exists public.mail_to_check(integer);
drop function if exists public.mail_finish(uuid, text, text, text);
drop function if exists public.mail_claim(integer);
drop function if exists public.mail_fill();
drop function if exists public.mail_service();
drop function if exists public.admin_save_mail_settings(integer, integer, text, text);
drop function if exists public.admin_mail_template(uuid, jsonb);
drop function if exists public.admin_mail_cancel(uuid, text);
drop function if exists public.admin_mail_history(uuid);
drop function if exists public.admin_mail_open(uuid);
drop function if exists public.admin_mail_send(jsonb);
drop function if exists public.admin_mail_reach(jsonb, text);
drop function if exists public.admin_mail_home(text);
drop function if exists public.mail_blocked(uuid, text);
drop function if exists public.mail_sent_today();
drop function if exists public.mail_setting(text, integer);
drop function if exists public.mail_staff();
drop function if exists public.rich_text_problem(text, text);
drop table if exists public.mail_recipients;
drop table if exists public.mails;
drop table if exists public.mail_templates;
delete from public.app_settings where key = 'admin_mail';
delete from public.feature_switches where key = 'admin_mail_enabled';
