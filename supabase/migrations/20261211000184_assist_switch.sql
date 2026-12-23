-- =============================================================================
-- Pilot lockdown: ASSIST_ENABLED (default off) covers drafting, listing for the buyer and sending.
-- AGENT_AUTOPILOT_ENABLED now also covers approving an option and the new-quote trigger.
-- Down: supabase/rollbacks/20261211000184_assist_switch.down.sql
-- =============================================================================

insert into public.app_settings (key, value)
values ('ASSIST_ENABLED', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;

create or replace function public.assist_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value->>'enabled')::boolean from public.app_settings where key = 'ASSIST_ENABLED'), false);
$$;
revoke all on function public.assist_enabled() from public, anon;
grant execute on function public.assist_enabled() to authenticated, service_role;

create or replace function public.admin_set_assist_enabled(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  insert into public.app_settings (key, value)
  values ('ASSIST_ENABLED', jsonb_build_object('enabled', coalesce(p_enabled, false)))
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'assist_enabled', 'app_settings', null, jsonb_build_object('enabled', coalesce(p_enabled, false)));
  return jsonb_build_object('ok', true, 'enabled', coalesce(p_enabled, false));
end;
$$;
revoke all on function public.admin_set_assist_enabled(boolean) from public, anon;
grant execute on function public.admin_set_assist_enabled(boolean) to authenticated;

alter function public.agent_hub_assist_turn(uuid, text, uuid, text, integer, text, integer, integer) rename to agent_hub_assist_turn_pre184;
revoke all on function public.agent_hub_assist_turn_pre184(uuid, text, uuid, text, integer, text, integer, integer) from public, anon, authenticated;
grant execute on function public.agent_hub_assist_turn_pre184(uuid, text, uuid, text, integer, text, integer, integer) to service_role;

create or replace function public.agent_hub_assist_turn(
  p_conversation_id uuid, p_vendor_message text, p_trigger_message_id uuid default null, p_draft_override text default null,
  p_amount_minor int default null, p_model text default 'rules', p_input_tokens int default 0, p_output_tokens int default 0
)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.assist_enabled() then
    return jsonb_build_object('ok', true, 'skipped', 'assist_disabled');
  end if;
  return public.agent_hub_assist_turn_pre184(p_conversation_id, p_vendor_message, p_trigger_message_id, p_draft_override,
                                             p_amount_minor, p_model, p_input_tokens, p_output_tokens);
end;
$$;
revoke all on function public.agent_hub_assist_turn(uuid, text, uuid, text, integer, text, integer, integer) from public, anon, authenticated;
grant execute on function public.agent_hub_assist_turn(uuid, text, uuid, text, integer, text, integer, integer) to service_role;

alter function public.buyer_list_assist_suggestions(uuid, text) rename to buyer_list_assist_suggestions_pre184;
revoke all on function public.buyer_list_assist_suggestions_pre184(uuid, text) from public, anon, authenticated;
grant execute on function public.buyer_list_assist_suggestions_pre184(uuid, text) to service_role;

create or replace function public.buyer_list_assist_suggestions(
  p_conversation_id uuid default null,
  p_status text default 'pending'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Off: the buyer gets nothing, so the card does not show. Staff can still read what exists.
  if not public.assist_enabled() and coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    return jsonb_build_object('suggestions', '[]'::jsonb, 'disabled', true);
  end if;
  return public.buyer_list_assist_suggestions_pre184(p_conversation_id, p_status);
end;
$$;
revoke all on function public.buyer_list_assist_suggestions(uuid, text) from public, anon, authenticated;
grant execute on function public.buyer_list_assist_suggestions(uuid, text) to authenticated, service_role;

alter function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text) rename to buyer_resolve_assist_suggestion_pre184;
revoke all on function public.buyer_resolve_assist_suggestion_pre184(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.buyer_resolve_assist_suggestion_pre184(uuid, text, text, text, text) to service_role;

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
begin
  if coalesce(p_action, '') <> 'skip' and not public.assist_enabled() then
    return jsonb_build_object('ok', false, 'error', 'assist_disabled', 'sent', false);
  end if;
  return public.buyer_resolve_assist_suggestion_pre184(p_suggestion_id, p_action, p_edited_body, p_skip_reason, p_via);
end;
$$;
revoke all on function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text) to authenticated, service_role;

alter function public.buyer_approve_autopilot_option(uuid, uuid) rename to buyer_approve_autopilot_option_pre184;
revoke all on function public.buyer_approve_autopilot_option_pre184(uuid, uuid) from public, anon, authenticated;
grant execute on function public.buyer_approve_autopilot_option_pre184(uuid, uuid) to service_role;

create or replace function public.buyer_approve_autopilot_option(p_request_id uuid, p_quote_id uuid)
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
  return public.buyer_approve_autopilot_option_pre184(p_request_id, p_quote_id);
end;
$$;
revoke all on function public.buyer_approve_autopilot_option(uuid, uuid) from public, anon, authenticated;
grant execute on function public.buyer_approve_autopilot_option(uuid, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.autopilot_on_quote_received()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_run public.autopilot_runs%rowtype;
  v_conv uuid;
  v_msg text;
begin
  if not public.autopilot_enabled() then
    return new;
  end if;
  select * into v_run
    from public.autopilot_runs
   where request_id = new.request_id and control_state = 'AUTOPILOT_ACTIVE';
  if not found then
    return new;
  end if;

  -- Link negotiation session + seed last vendor amount.
  perform public.negotiation_ensure_session(new.request_id, new.vendor_profile_id, new.id);
  update public.negotiation_sessions
     set last_vendor_amount_minor = coalesce(last_vendor_amount_minor, new.amount_minor),
         conversation_id = coalesce(conversation_id, (
           select c.id from public.conversations c
            where c.request_id = new.request_id and c.kind = 'buyer_vendor'
              and exists (
                select 1 from public.conversation_participants cp
                 where cp.conversation_id = c.id and cp.vendor_profile_id = new.vendor_profile_id
              )
            limit 1
         ))
   where request_id = new.request_id and vendor_profile_id = new.vendor_profile_id
     and buyer_controlled is not true;

  select c.id into v_conv
    from public.conversations c
   where c.request_id = new.request_id and c.kind = 'buyer_vendor'
     and exists (
       select 1 from public.conversation_participants cp
        where cp.conversation_id = c.id and cp.vendor_profile_id = new.vendor_profile_id
     )
   limit 1;

  if v_conv is null then
    begin
      v_conv := (
        (public.conversation_ensure_buyer_vendor(new.request_id, new.vendor_profile_id))
        ->> 'conversation_id'
      )::uuid;
    exception when others then
      v_conv := null;
    end;
  end if;

  if v_conv is null then
    return new;
  end if;

  v_msg := coalesce(nullif(trim(new.message), ''), format('Quote %s naira', round(new.amount_minor / 100.0)));
  begin
    perform public.agent_hub_autopilot_turn(
      v_conv, v_msg, null, null, new.amount_minor, 'rules', 0, 0
    );
  exception when others then
    null;
  end;
  return new;
end;
$function$;
revoke all on function public.autopilot_on_quote_received() from public, anon, authenticated;
