-- Rollback of 20261211000103_push_subscription_owner. Rows are kept; rows removed by the up migration's
-- one-row-per-endpoint step are not restored.
drop function if exists public.remove_push_subscription(text);
drop function if exists public.save_push_subscription(text, jsonb, text);
drop index if exists public.push_subscriptions_endpoint_key;
drop policy if exists push_subscriptions_own_select on public.push_subscriptions;
grant insert, update, delete on table public.push_subscriptions to authenticated;
