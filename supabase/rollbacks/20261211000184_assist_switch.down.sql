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
drop function if exists public.buyer_approve_autopilot_option(uuid, uuid);
alter function public.buyer_approve_autopilot_option_pre184(uuid, uuid) rename to buyer_approve_autopilot_option;
grant execute on function public.buyer_approve_autopilot_option(uuid, uuid) to authenticated;
drop function if exists public.buyer_resolve_assist_suggestion(uuid, text, text, text, text);
alter function public.buyer_resolve_assist_suggestion_pre184(uuid, text, text, text, text) rename to buyer_resolve_assist_suggestion;
grant execute on function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text) to authenticated, service_role;
drop function if exists public.buyer_list_assist_suggestions(uuid, text);
alter function public.buyer_list_assist_suggestions_pre184(uuid, text) rename to buyer_list_assist_suggestions;
grant execute on function public.buyer_list_assist_suggestions(uuid, text) to authenticated, service_role;
drop function if exists public.agent_hub_assist_turn(uuid, text, uuid, text, integer, text, integer, integer);
alter function public.agent_hub_assist_turn_pre184(uuid, text, uuid, text, integer, text, integer, integer) rename to agent_hub_assist_turn;
grant execute on function public.agent_hub_assist_turn(uuid, text, uuid, text, integer, text, integer, integer) to service_role;
drop function if exists public.admin_set_assist_enabled(boolean);
drop function if exists public.assist_enabled();
delete from public.app_settings where key = 'ASSIST_ENABLED';
