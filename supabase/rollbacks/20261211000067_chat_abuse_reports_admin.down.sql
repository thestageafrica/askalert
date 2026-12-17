-- Down for 20261211000067_chat_abuse_reports_admin.sql
drop function if exists public.admin_set_chat_report_status(uuid, text, text);
drop function if exists public.admin_list_chat_reports(text);
drop function if exists public.conversation_report_abuse(uuid, text, uuid, text);
-- Restore the three-argument reporter from 20260392000001_vendor_ask_relay_p101.sql.
drop index if exists public.conversation_abuse_reports_status_idx;
alter table public.conversation_abuse_reports drop constraint if exists conversation_abuse_reports_status_check;
alter table public.conversation_abuse_reports drop constraint if exists conversation_abuse_reports_category_check;
alter table public.conversation_abuse_reports
  drop column if exists resolved_at,
  drop column if exists resolved_by,
  drop column if exists resolution_note,
  drop column if exists status,
  drop column if exists reporter_role,
  drop column if exists category;
