-- Down for 20261211000066_autopilot_flag.sql: drop the wrappers, restore the original names and grants.
drop function if exists public.buyer_confirm_autopilot(uuid, jsonb, boolean);
alter function public.buyer_confirm_autopilot_core(uuid, jsonb, boolean) rename to buyer_confirm_autopilot;
revoke all on function public.buyer_confirm_autopilot(uuid, jsonb, boolean) from public;
grant execute on function public.buyer_confirm_autopilot(uuid, jsonb, boolean) to authenticated;

drop function if exists public.buyer_autopilot_control(uuid, text, uuid);
alter function public.buyer_autopilot_control_core(uuid, text, uuid) rename to buyer_autopilot_control;
revoke all on function public.buyer_autopilot_control(uuid, text, uuid) from public;
grant execute on function public.buyer_autopilot_control(uuid, text, uuid) to authenticated;

drop function if exists public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int);
alter function public.agent_hub_autopilot_turn_core(uuid, text, uuid, text, int, text, int, int) rename to agent_hub_autopilot_turn;
revoke all on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) from public;
grant execute on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) to authenticated, service_role;

drop function if exists public.autopilot_present_shortlist(uuid);
alter function public.autopilot_present_shortlist_core(uuid) rename to autopilot_present_shortlist;
revoke all on function public.autopilot_present_shortlist(uuid) from public;
grant execute on function public.autopilot_present_shortlist(uuid) to authenticated, service_role;

drop function if exists public.autopilot_enabled();
delete from public.app_settings where key = 'AGENT_AUTOPILOT_ENABLED';
