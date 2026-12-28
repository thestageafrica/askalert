drop function if exists public.admin_wallet_ledger(uuid, text, integer);
drop function public.consume_entitlement(uuid, text, text, jsonb, text);
alter function public.consume_entitlement_pre350(uuid, text, text, jsonb, text) rename to consume_entitlement;
revoke all on function public.consume_entitlement(uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.consume_entitlement(uuid, text, text, jsonb, text) to authenticated, service_role;
-- The unguarded sandbox purchase is not handed back to signed-in users: rolling back must not reopen it.
drop function public.sandbox_complete_plan_purchase(text, text);
alter function public.sandbox_complete_plan_purchase_pre350(text, text) rename to sandbox_complete_plan_purchase;
revoke all on function public.sandbox_complete_plan_purchase(text, text) from public, anon, authenticated;
grant execute on function public.sandbox_complete_plan_purchase(text, text) to service_role;
drop function if exists public.admin_set_feature_switch(text, boolean, text);
drop function if exists public.admin_get_feature_switches();
drop function if exists public.my_feature_switches();
drop function if exists public.feature_on(text);
drop table if exists public.feature_switches;
notify pgrst, 'reload schema';
