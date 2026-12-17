-- Down for 20261211000068_claude_plumbing.sql
drop function if exists public.admin_ai_cost_summary(integer);
drop function if exists public.admin_set_agent_caps(jsonb, jsonb);
drop function if exists public.admin_set_agent_price(text, numeric, numeric, numeric, boolean);
drop function if exists public.admin_set_agent_model(text, text, text, integer, integer, numeric, boolean);
drop function if exists public.admin_get_agent_config();
drop function if exists public.service_claude_record(text, text, integer, integer, integer, integer, text, text, uuid, text, text, integer);
drop function if exists public.service_claude_gate(text, uuid, text);
drop function if exists public.claude_cost_kobo(text, integer, integer, integer);
delete from public.app_settings where key in ('agent.fx', 'agent.spend_caps');
drop table if exists public.ai_call_log;
drop table if exists public.agent_model_prices;
drop table if exists public.agent_models;
