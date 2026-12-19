-- Migration 121: the other STABLE function found by scenario 172 that writes through a function it calls.
--
-- conversation_hub_for_whatsapp_thread -> conversation_ensure_buyer_concierge, which inserts.
-- The web app does not call it (the WhatsApp side does), but it has the same defect as
-- buyer_get_autopilot_status: a write inside a read-only transaction. VOLATILE is always safe.
-- Down: supabase/rollbacks/20261211000121_stable_writers_made_volatile.down.sql

alter function public.conversation_hub_for_whatsapp_thread(uuid) volatile;
