-- Rollback for 20261211000433_whatsapp_delivery_outcome.sql
drop trigger if exists whatsapp_outbox_buyer_delivery_sync on public.whatsapp_outbox;
drop function if exists public.whatsapp_outbox_buyer_delivery_sync();
