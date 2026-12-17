-- Down for 20261211000085_whatsapp_two_way_relay.sql
drop trigger if exists whatsapp_outbox_shape on public.whatsapp_outbox;
drop function if exists public.whatsapp_outbox_shape();
drop function if exists public.whatsapp_relay_inbound(uuid, text, text, uuid);
