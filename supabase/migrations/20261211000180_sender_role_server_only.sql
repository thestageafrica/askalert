-- =============================================================================
-- Findings A and C: the sender role comes from the server session. A signed-in person cannot send as the
-- agent or run an internal turn.
-- Down: supabase/rollbacks/20261211000180_sender_role_server_only.down.sql
-- =============================================================================

revoke all on function public.agent_hub_assist_turn(uuid, text, uuid, text, integer, text, integer, integer) from public, anon, authenticated;
grant execute on function public.agent_hub_assist_turn(uuid, text, uuid, text, integer, text, integer, integer) to service_role;
revoke all on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, integer, text, integer, integer) from public, anon, authenticated;
grant execute on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, integer, text, integer, integer) to service_role;
revoke all on function public.agent_hub_concierge_turn(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.agent_hub_concierge_turn(uuid, text, boolean) to service_role;
revoke all on function public.agent_hub_vendor_liaison_turn(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.agent_hub_vendor_liaison_turn(uuid, text, boolean) to service_role;
revoke all on function public.agent_record_decision(text, text, uuid, uuid, uuid, text, text, integer, integer, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.agent_record_decision(text, text, uuid, uuid, uuid, text, text, integer, integer, jsonb, text, jsonb) to service_role;
revoke all on function public.agent_moderate_relay(uuid, text, text) from public, anon, authenticated;
grant execute on function public.agent_moderate_relay(uuid, text, text) to service_role;
revoke all on function public.autopilot_on_quote_received() from public, anon, authenticated;
grant execute on function public.autopilot_on_quote_received() to service_role;
revoke all on function public.negotiation_ensure_session(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.negotiation_ensure_session(uuid, uuid, uuid) to service_role;
revoke all on function public.booking_other_party(public.bookings, text) from public, anon, authenticated;
grant execute on function public.booking_other_party(public.bookings, text) to service_role;

alter function public.conversation_send(uuid, text, text, text) rename to conversation_send_pre180;
revoke all on function public.conversation_send_pre180(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send_pre180(uuid, text, text, text) to service_role;

create or replace function public.conversation_send(
  p_conversation_id uuid,
  p_body text,
  p_channel text default 'in_app',
  p_sender_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Only server code may name a sender role. 'askalert.server_agent_send' is set by an approved-draft send,
  -- inside this database, and cannot be set through the API.
  if p_sender_role is not null
     and coalesce(auth.role(), '') <> 'service_role'
     and not (p_sender_role = 'system' and public.is_admin())
     and not (p_sender_role = 'agent' and coalesce(current_setting('askalert.server_agent_send', true), '') = 'on') then
    raise exception 'forbidden_sender';
  end if;
  return public.conversation_send_pre180(p_conversation_id, p_body, p_channel, p_sender_role);
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

alter function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text) rename to buyer_resolve_assist_suggestion_pre180;
revoke all on function public.buyer_resolve_assist_suggestion_pre180(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.buyer_resolve_assist_suggestion_pre180(uuid, text, text, text, text) to service_role;

create or replace function public.buyer_resolve_assist_suggestion(
  p_suggestion_id uuid,
  p_action text,
  p_edited_body text default null,
  p_skip_reason text default null,
  p_via text default 'in_app'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conv uuid;
  v_body text := p_edited_body;
  v_mod jsonb;
  v_res jsonb;
begin
  -- An edited draft is the buyer's own words: check the raw text and mask it like any buyer message.
  if p_action = 'edit' and p_edited_body is not null then
    select s.conversation_id into v_conv from public.agent_suggestions s
     where s.id = p_suggestion_id
       and (coalesce(auth.role(), '') = 'service_role' or s.buyer_user_id = auth.uid() or public.is_admin());
    if v_conv is not null then
      v_mod := public.agent_moderate_relay(v_conv, p_edited_body, 'buyer');
      if coalesce((v_mod->>'safe_to_relay')::boolean, true) is not true and coalesce(v_mod->>'risk', '') = 'high'
         and ((v_mod->'flags') @> '"scam"'::jsonb or (v_mod->'flags') @> '"prompt_injection"'::jsonb) then
        return jsonb_build_object('ok', false, 'error', 'moderator_blocked', 'moderator', v_mod);
      end if;
      v_body := public.conversation_hub_mask_body(p_edited_body)->>'body';
    end if;
  end if;
  perform set_config('askalert.server_agent_send', 'on', true);
  v_res := public.buyer_resolve_assist_suggestion_pre180(p_suggestion_id, p_action, v_body, p_skip_reason, p_via);
  perform set_config('askalert.server_agent_send', 'off', true);
  return v_res;
end;
$$;
revoke all on function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text) to authenticated, service_role;
