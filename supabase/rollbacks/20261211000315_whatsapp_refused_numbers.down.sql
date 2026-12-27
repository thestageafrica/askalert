-- Drops the count of refused numbers. Payloads already cleared stay cleared.
drop function if exists public.whatsapp_clear_webhook_payloads(text[]);
drop function if exists public.whatsapp_record_refused(text, text);
drop table if exists public.whatsapp_refused_daily;
