-- Rollback of 20261211000022_closed_booking_what_now.sql
drop function if exists public.admin_close_booking_appeal(uuid, text, text);
drop function if exists public.admin_list_booking_appeals(text);
drop function if exists public.booking_request_appeal(uuid, text);
drop function if exists public.booking_set_chat_free(uuid, boolean);
drop function if exists public.booking_propose_new_time(uuid);
drop function if exists public.conversation_send(uuid, text, text, text);
alter function public.conversation_send_pre22(uuid, text, text, text) rename to conversation_send;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;
drop function if exists public.booking_closure_summary(uuid);
drop function if exists public.booking_decided_at(uuid);
drop function if exists public.booking_chat_rule(uuid, text);
drop function if exists public.booking_close_info(uuid);
delete from public.notification_templates where event_key = 'booking_appeal_decided';
drop table if exists public.booking_appeals;
drop table if exists public.booking_closure_state;
