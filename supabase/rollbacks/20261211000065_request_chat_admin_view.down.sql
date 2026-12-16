drop trigger if exists messages_notify_admins_buyer_reply on public.messages;
drop function if exists public.notify_admins_buyer_reply();
drop function if exists public.admin_request_chat(uuid);
-- admin_message_request_buyer: restore the version in 20261211000064_admin_request_buyer_and_chat.sql.
