-- Rollback Prompt 102: Claude Assist / suggestions / circuit breaker.

drop function if exists public.buyer_resolve_assist_suggestion(uuid, text, text, text, text);
drop function if exists public.buyer_list_assist_suggestions(uuid, text);
drop function if exists public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int);
drop function if exists public.agent_hub_vendor_liaison_turn(uuid, text, boolean);
drop function if exists public.agent_moderate_relay(uuid, text, text);
drop function if exists public.agent_circuit_breaker_record(boolean);
drop function if exists public.agent_circuit_breaker_open();
drop function if exists public.agent_circuit_breaker_state();
drop function if exists public.agent_format_outbound(text, boolean);
drop function if exists public.agent_assistant_settings();

drop table if exists public.agent_suggestions;

delete from public.app_settings where key in ('agent.assistant', 'agent.circuit_breaker');

-- Restore pending-action kinds without assist_edit_prompt (P101 set).
alter table public.whatsapp_pending_actions
  drop constraint if exists whatsapp_pending_actions_kind_check;
alter table public.whatsapp_pending_actions
  add constraint whatsapp_pending_actions_kind_check
  check (kind in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt'));

-- Note: conversation_send / concierge / admin_list / agent_record_decision
-- remain as last applied P101/P85 definitions after a full migrate replay.
-- Prefer migrate down only in disposable verify DBs.
