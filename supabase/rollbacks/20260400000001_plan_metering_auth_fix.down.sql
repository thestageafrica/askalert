-- Rollback: restore anon grants removed by 20260400000001.
-- In practice these functions must never be callable by anon; this rollback
-- exists only to satisfy the rollback-file requirement.
grant execute on function public.get_my_plan_state(text) to anon;
grant execute on function public.consume_entitlement(uuid, text, text, jsonb, text) to anon;
grant execute on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text) to anon;
grant execute on function public.buyer_list_notifications(integer, integer) to anon;
grant execute on function public.buyer_get_autopilot_status(uuid) to anon;
