-- Rollback Prompt 100 buyer quote notify drain / notifications RPC.

drop function if exists public.finish_buyer_update_delivery(uuid, text, text, integer, jsonb);
drop function if exists public.claim_buyer_update_deliveries(integer);
drop function if exists public.buyer_list_notifications(integer, integer);
drop function if exists public.buyer_mark_notification_read(uuid);
drop function if exists public.buyer_mark_all_notifications_read();

drop index if exists public.buyer_update_deliveries_queued_uniq;
drop index if exists public.buyer_update_deliveries_notif_idx;
drop index if exists public.buyer_update_deliveries_claim_idx;

alter table public.buyer_update_deliveries
  drop column if exists notification_id,
  drop column if exists not_before,
  drop column if exists claimed_at,
  drop column if exists attempt_count;

-- Restore prior fan-out / buyer_get_request from Prompt 87 / hub-parity by re-applying those migrations.
-- This rollback only drops P100 additions; full function bodies live in earlier migrations.
