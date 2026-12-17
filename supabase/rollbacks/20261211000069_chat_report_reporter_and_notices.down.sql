-- Down for 20261211000069_chat_report_reporter_and_notices.sql
drop function if exists public.chat_report_notify(public.conversation_abuse_reports, text, text);
delete from public.notification_templates where event_key = 'chat_report_update';
-- admin_set_chat_report_status and admin_list_chat_reports: restore the versions in
-- 20261211000067_chat_abuse_reports_admin.sql.
