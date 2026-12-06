drop function if exists public.admin_reset_buyer_request_usage(uuid, text);
drop function if exists public.conversation_sync_thread_messages(uuid);
drop function if exists public.conversation_hub_for_whatsapp_thread(uuid);
-- Restore conversation_attach_thread_message from 20260383000001 migration if rolling back.