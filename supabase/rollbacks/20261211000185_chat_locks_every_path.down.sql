drop function if exists public.conversation_notify_relay(uuid, uuid, text, text, boolean);
alter function public.conversation_notify_relay_pre185(uuid, uuid, text, text, boolean) rename to conversation_notify_relay;
grant execute on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) to service_role;
drop function if exists public.conversation_send(uuid, text, text, text);
alter function public.conversation_send_pre185(uuid, text, text, text) rename to conversation_send;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;
drop function if exists public.conversation_chat_block(uuid, text);
