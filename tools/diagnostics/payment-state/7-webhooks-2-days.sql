-- READ-ONLY. See README.md in this folder.
-- 7. Did any Flutterwave webhook reach us at all in the last 2 days?
--    0 here while payments were made = the webhook URL or secret hash in the dashboard (test mode) is wrong,
--    or the Worker secrets (FLW_SECRET_HASH, WEBHOOK_SHARED_SECRET, SUPABASE_FUNCTION_URL) do not match.
select 'webhooks_2d' as part, count(*) as received, max(received_at) as latest
  from public.webhook_events where source = 'flutterwave' and received_at > now() - interval '2 days';
