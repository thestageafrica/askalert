drop function if exists public.admin_list_agent_decisions(int);
drop function if exists public.agent_hub_concierge_turn(uuid, text, boolean);
drop function if exists public.agent_record_decision(text, text, uuid, uuid, uuid, text, text, int, int, jsonb, text, jsonb);
drop function if exists public.admin_set_agent_kill_switch(boolean, uuid[]);
drop function if exists public.agent_is_killed(uuid);
drop function if exists public.agent_kill_switch_state();
drop table if exists public.agent_decisions;
delete from public.app_settings where key in ('agent.kill_switch', 'agent.default_model');
