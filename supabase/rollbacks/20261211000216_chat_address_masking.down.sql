-- Down for 20261211000216_chat_address_masking.sql. Cards already posted stay in their chats.
drop trigger if exists payments_post_address_card on public.payments;
drop function if exists public.post_visit_address_card();
drop function if exists public.conversation_send(uuid, text, text, text);
alter function public.conversation_send_pre216(uuid, text, text, text) rename to conversation_send;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;
drop trigger if exists messages_mask_address on public.messages;
drop function if exists public.messages_mask_address();
drop function if exists public.conversation_address_unlocked(uuid);
drop function if exists public.mask_street_address(text);
