-- Rollback Prompt 103: Autopilot + take-over.

drop trigger if exists autopilot_on_quote_received on public.quotes;
drop function if exists public.autopilot_on_quote_received();

drop function if exists public.buyer_approve_autopilot_option(uuid, uuid);
drop function if exists public.autopilot_present_shortlist(uuid);
drop function if exists public.buyer_get_autopilot_status(uuid);
drop function if exists public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int);
drop function if exists public.admin_autopilot_takeover(uuid);
drop function if exists public.buyer_autopilot_control(uuid, text, uuid);
drop function if exists public.buyer_confirm_autopilot(uuid, jsonb, boolean);
drop function if exists public.buyer_estimate_autopilot_cost(uuid);

drop table if exists public.autopilot_runs;

alter table public.negotiation_sessions drop column if exists buyer_controlled;
alter table public.negotiation_sessions drop column if exists control_note;

-- conversation_send / agent_hub_assist_turn remain as last applied definitions after a full migrate replay.
-- Prefer migrate down only in disposable verify DBs.
