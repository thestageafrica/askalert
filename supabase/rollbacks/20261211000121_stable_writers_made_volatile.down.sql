-- Rollback for migration 121.
alter function public.conversation_hub_for_whatsapp_thread(uuid) stable;
