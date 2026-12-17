-- =============================================================================
-- Autopilot off switch (Prompt 138 follow-up, before Prompt 139).
--  * app_settings key AGENT_AUTOPILOT_ENABLED, default false.
--  * Starting, continuing or sending for Autopilot refuses on the server while it is false.
--  * Pause, stop and take-over still work so a buyer or admin can always stop a running mission.
--  * No change to Match, Relay or Assist, and none to the negotiation maths.
-- Method: each Autopilot entry point is renamed to *_core and a thin wrapper of the same name
-- checks the flag first, then calls the core unchanged.
-- Down: supabase/rollbacks/20261211000066_autopilot_flag.down.sql
-- =============================================================================

insert into public.app_settings (key, value)
values ('AGENT_AUTOPILOT_ENABLED', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;

create or replace function public.autopilot_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select (value->>'enabled')::boolean from public.app_settings where key = 'AGENT_AUTOPILOT_ENABLED'),
    false);
$$;
revoke all on function public.autopilot_enabled() from public, anon;
grant execute on function public.autopilot_enabled() to authenticated, service_role;

-- Start -------------------------------------------------------------------------------------------
alter function public.buyer_confirm_autopilot(uuid, jsonb, boolean) rename to buyer_confirm_autopilot_core;
revoke all on function public.buyer_confirm_autopilot_core(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.buyer_confirm_autopilot_core(uuid, jsonb, boolean) to service_role;

create or replace function public.buyer_confirm_autopilot(
  p_request_id uuid,
  p_settings jsonb default '{}'::jsonb,
  p_confirm boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.autopilot_enabled() then
    return jsonb_build_object('ok', false, 'code', 'autopilot_disabled',
                              'message', 'Autopilot is not available yet. You can use Assist instead.');
  end if;
  return public.buyer_confirm_autopilot_core(p_request_id, p_settings, p_confirm);
end;
$$;
revoke all on function public.buyer_confirm_autopilot(uuid, jsonb, boolean) from public, anon;
grant execute on function public.buyer_confirm_autopilot(uuid, jsonb, boolean) to authenticated;

-- Continue (resume and hand-back) -------------------------------------------------------------------
alter function public.buyer_autopilot_control(uuid, text, uuid) rename to buyer_autopilot_control_core;
revoke all on function public.buyer_autopilot_control_core(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.buyer_autopilot_control_core(uuid, text, uuid) to service_role;

create or replace function public.buyer_autopilot_control(
  p_request_id uuid,
  p_action text,
  p_vendor_profile_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(trim(coalesce(p_action, ''))) in ('resume', 'hand_back') and not public.autopilot_enabled() then
    return jsonb_build_object('ok', false, 'code', 'autopilot_disabled',
                              'message', 'Autopilot is not available right now. Nothing will be sent for you.');
  end if;
  return public.buyer_autopilot_control_core(p_request_id, p_action, p_vendor_profile_id);
end;
$$;
revoke all on function public.buyer_autopilot_control(uuid, text, uuid) from public, anon;
grant execute on function public.buyer_autopilot_control(uuid, text, uuid) to authenticated;

-- Send and continue on a vendor message or quote -----------------------------------------------------
alter function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) rename to agent_hub_autopilot_turn_core;
revoke all on function public.agent_hub_autopilot_turn_core(uuid, text, uuid, text, int, text, int, int) from public, anon, authenticated;
grant execute on function public.agent_hub_autopilot_turn_core(uuid, text, uuid, text, int, text, int, int) to service_role;

create or replace function public.agent_hub_autopilot_turn(
  p_conversation_id uuid,
  p_vendor_message text,
  p_trigger_message_id uuid default null,
  p_draft_override text default null,
  p_amount_minor int default null,
  p_model text default 'rules',
  p_input_tokens int default 0,
  p_output_tokens int default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.autopilot_enabled() then
    return jsonb_build_object('ok', false, 'code', 'autopilot_disabled', 'sent', false,
                              'message', 'Autopilot is not available right now. Nothing was sent.');
  end if;
  return public.agent_hub_autopilot_turn_core(
    p_conversation_id, p_vendor_message, p_trigger_message_id, p_draft_override,
    p_amount_minor, p_model, p_input_tokens, p_output_tokens);
end;
$$;
revoke all on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) from public, anon;
grant execute on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) to authenticated, service_role;

-- Shortlist (the agent bringing results back) -------------------------------------------------------
alter function public.autopilot_present_shortlist(uuid) rename to autopilot_present_shortlist_core;
revoke all on function public.autopilot_present_shortlist_core(uuid) from public, anon, authenticated;
grant execute on function public.autopilot_present_shortlist_core(uuid) to service_role;

create or replace function public.autopilot_present_shortlist(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.autopilot_enabled() then
    return jsonb_build_object('ok', false, 'code', 'autopilot_disabled',
                              'message', 'Autopilot is not available right now.');
  end if;
  return public.autopilot_present_shortlist_core(p_request_id);
end;
$$;
revoke all on function public.autopilot_present_shortlist(uuid) from public, anon;
grant execute on function public.autopilot_present_shortlist(uuid) to authenticated, service_role;
