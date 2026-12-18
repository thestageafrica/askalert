-- One waiting push or WhatsApp per request, vendor and milestone for vendor_offer, instead of one per milestone,
-- so two vendors quoting within a minute both reach the buyer. Every other milestone keeps the old rule:
-- one waiting notice per request, milestone and channel. One vendor quoting twice still queues one waiting notice.
-- Down: supabase/rollbacks/20261211000101_vendor_offer_queue_per_vendor.down.sql

drop index if exists public.buyer_update_deliveries_queued_uniq;

create unique index buyer_update_deliveries_queued_uniq
  on public.buyer_update_deliveries (request_id, milestone, channel)
  where status = 'queued' and milestone <> 'vendor_offer';

create unique index buyer_update_deliveries_offer_queued_uniq
  on public.buyer_update_deliveries (request_id, channel, (payload->>'vendorProfileId'))
  where status = 'queued' and milestone = 'vendor_offer';
