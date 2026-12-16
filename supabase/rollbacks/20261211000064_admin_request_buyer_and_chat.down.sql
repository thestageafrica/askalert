drop function if exists public.admin_get_request_buyer(uuid);
drop function if exists public.conversation_attach_thread_message(uuid, uuid, uuid);
alter function public.conversation_attach_thread_message_pre64(uuid, uuid, uuid)
  rename to conversation_attach_thread_message;
revoke all on function public.conversation_attach_thread_message(uuid, uuid, uuid) from public, anon;
grant execute on function public.conversation_attach_thread_message(uuid, uuid, uuid) to service_role;
-- admin_message_request_buyer: restore the version in 20260364000001_admin_request_management.sql.
drop trigger if exists messages_vendor_mode_guard on public.messages;
drop function if exists public.messages_keep_vendor_mode_out_of_buyer_chat();
alter table public.messages drop constraint if exists messages_party_mode_check;
alter table public.messages drop column if exists party_mode;
