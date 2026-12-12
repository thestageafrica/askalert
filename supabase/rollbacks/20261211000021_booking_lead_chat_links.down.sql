-- Rollback of 20261211000021_booking_lead_chat_links.sql
drop function if exists public.vendor_lead_open_chat(uuid);
drop function if exists public.vendor_lead_booking(uuid);
drop function if exists public.booking_open_chat(uuid);
drop function if exists public.booking_links(uuid);
