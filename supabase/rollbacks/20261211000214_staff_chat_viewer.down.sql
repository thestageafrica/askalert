-- Down for 20261211000214_staff_chat_viewer.sql. Dropping staff_chat_views deletes the viewing record:
-- export it first if it must be kept.
drop function if exists public.admin_set_chat_view_limit(integer, text);
drop function if exists public.admin_list_chat_views(uuid, uuid);
drop function if exists public.admin_open_conversation(uuid, text, text, uuid);
drop function if exists public.staff_chat_case(uuid, text, uuid);
drop function if exists public.conversation_dispute_cases(uuid);
drop table if exists public.staff_chat_views;
drop function if exists public.staff_chat_views_append_only();
delete from public.app_settings where key = 'staff_chat_view.limit';
