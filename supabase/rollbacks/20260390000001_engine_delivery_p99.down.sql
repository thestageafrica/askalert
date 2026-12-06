-- Rollback Prompt 99 engine delivery helpers. Function bodies return to prior
-- migrations on full replay (P97 engines / P82 / P64).

drop trigger if exists whatsapp_outbox_lead_delivery_sync on public.whatsapp_outbox;
drop function if exists public.whatsapp_outbox_lead_delivery_sync();
drop function if exists public.record_lead_delivery_outcome(uuid, text, text, text, jsonb);
drop function if exists public.request_lead_channel_fallbacks(uuid, uuid, uuid, text, text, text);
drop function if exists public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer);
drop function if exists public.admin_set_leads_live(boolean);
drop function if exists public.admin_get_leads_live();
drop function if exists public.admin_request_quote_list_json(uuid, uuid);

alter table public.lead_delivery_attempts
  drop constraint if exists lead_delivery_attempts_status_check;

alter table public.lead_delivery_attempts
  add constraint lead_delivery_attempts_status_check
  check (status in ('attempted', 'sent', 'failed', 'skipped'));

select 1;
