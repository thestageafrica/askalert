-- Prompt 106: harden grants on user-facing plan/notification/autopilot RPCs.
-- All functions already use SECURITY DEFINER + auth.uid() internally.
-- This migration makes the GRANT/REVOKE explicit and idempotent so a fresh
-- deployment cannot accidentally leave anon access open.

-- get_my_plan_state
revoke all on function public.get_my_plan_state(text) from public, anon;
grant execute on function public.get_my_plan_state(text) to authenticated, service_role;

-- consume_entitlement
revoke all on function public.consume_entitlement(uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.consume_entitlement(uuid, text, text, jsonb, text)
  to authenticated, service_role;

-- consume_entitlement_or_raise
revoke all on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text)
  to authenticated, service_role;

-- sandbox_complete_plan_purchase
revoke all on function public.sandbox_complete_plan_purchase(text, text) from public, anon;
grant execute on function public.sandbox_complete_plan_purchase(text, text) to authenticated;

-- buyer_list_notifications
revoke all on function public.buyer_list_notifications(integer, integer) from public, anon;
grant execute on function public.buyer_list_notifications(integer, integer) to authenticated;

-- buyer_mark_notification_read (keep consistent)
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'buyer_mark_notification_read'
  ) then
    execute 'revoke all on function public.buyer_mark_notification_read(uuid) from public, anon';
    execute 'grant execute on function public.buyer_mark_notification_read(uuid) to authenticated';
  end if;
end $$;

-- buyer_mark_all_notifications_read
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'buyer_mark_all_notifications_read'
  ) then
    execute 'revoke all on function public.buyer_mark_all_notifications_read() from public, anon';
    execute 'grant execute on function public.buyer_mark_all_notifications_read() to authenticated';
  end if;
end $$;

-- buyer_get_autopilot_status
revoke all on function public.buyer_get_autopilot_status(uuid) from public, anon;
grant execute on function public.buyer_get_autopilot_status(uuid) to authenticated;

-- ensure_plan_assignment (called internally but used by plan helpers)
revoke all on function public.ensure_plan_assignment(uuid, text) from public, anon;
grant execute on function public.ensure_plan_assignment(uuid, text) to authenticated, service_role;

-- ensure_credit_wallet
revoke all on function public.ensure_credit_wallet(uuid, text) from public, anon;
grant execute on function public.ensure_credit_wallet(uuid, text) to authenticated, service_role;

-- usage_count_for_meter (called internally only)
revoke all on function public.usage_count_for_meter(uuid, text, text, timestamptz) from public, anon;
