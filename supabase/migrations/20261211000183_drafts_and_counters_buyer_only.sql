-- =============================================================================
-- Findings B and F: drafts, counters and the take-over summary are for the buyer and staff only.
-- Down: supabase/rollbacks/20261211000183_drafts_and_counters_buyer_only.down.sql
-- =============================================================================

create or replace function public.buyer_list_assist_suggestions(
  p_conversation_id uuid default null,
  p_status text default 'pending'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_staff boolean;
  v_rows jsonb;
  v_others integer;
begin
  if v_uid is null and not v_service then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_staff := not v_service and public.is_admin();

  -- Drafts, their basis and their counters belong to the buyer. Staff may read them, and that read is logged.
  -- Being in the conversation is not enough.
  select coalesce(jsonb_agg(to_jsonb(t) - 'buyer_user_id' order by t.created_at desc), '[]'::jsonb),
         count(*) filter (where t.buyer_user_id is distinct from v_uid)
    into v_rows, v_others
    from (
      select s.id, s.created_at, s.request_id, s.conversation_id, s.status, s.draft_body, s.final_body,
             s.skip_reason, s.amount_minor, s.model, s.resolved_at, s.resolved_via, s.metadata, s.buyer_user_id
        from public.agent_suggestions s
       where (v_service or v_staff or s.buyer_user_id = v_uid)
         and (p_conversation_id is null or s.conversation_id = p_conversation_id)
         and (p_status is null or p_status = 'any' or s.status = p_status)
       order by s.created_at desc
       limit 50
    ) t;

  if v_staff and v_others > 0 then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (v_uid::text, 'assist_drafts_read', 'agent_suggestions', null,
            jsonb_build_object('conversation_id', p_conversation_id, 'count', v_others));
  end if;

  return jsonb_build_object('suggestions', coalesce(v_rows, '[]'::jsonb));
end;
$$;
revoke all on function public.buyer_list_assist_suggestions(uuid, text) from public, anon;
grant execute on function public.buyer_list_assist_suggestions(uuid, text) to authenticated, service_role;

drop policy if exists agent_suggestions_buyer_select on public.agent_suggestions;
create policy agent_suggestions_buyer_select on public.agent_suggestions
  for select to authenticated using (buyer_user_id = auth.uid());

-- The vendor's own row held the buyer's proposed counter before it was sent. Nothing reads it as the vendor.
drop policy if exists negotiation_sessions_vendor on public.negotiation_sessions;

-- Demo-era policies: anyone with the public key could read and write every chat.
drop policy if exists messages_anon_all on public.messages;
drop policy if exists threads_anon_all on public.threads;

CREATE OR REPLACE FUNCTION public.buyer_autopilot_control_core(p_request_id uuid, p_action text, p_vendor_profile_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_run public.autopilot_runs%rowtype;
  v_action text := lower(trim(coalesce(p_action, '')));
  v_conv uuid;
  v_summary text;
  v_session public.negotiation_sessions%rowtype;
  v_alias text;
  v_vendor_line text := 'The buyer is now replying directly';
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_run from public.autopilot_runs where request_id = p_request_id for update;
  if not found or v_run.buyer_user_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_action not in ('pause', 'resume', 'stop', 'take_over_vendor', 'take_over_all', 'hand_back') then
    raise exception 'bad_action' using errcode = '22023';
  end if;

  if v_run.control_state = 'ADMIN_CONTROLLED' and v_action <> 'stop' then
    return jsonb_build_object('ok', false, 'code', 'admin_controlled', 'message', 'AskAlert team has this request.');
  end if;
  if v_run.control_state = 'STOPPED' and v_action not in ('hand_back') then
    return jsonb_build_object('ok', false, 'code', 'stopped', 'message', 'Autopilot already stopped. Confirm again to restart.');
  end if;

  if v_action = 'pause' then
    if v_run.control_state <> 'AUTOPILOT_ACTIVE' then
      return jsonb_build_object('ok', false, 'code', 'bad_state', 'control_state', v_run.control_state);
    end if;
    update public.autopilot_runs
       set control_state = 'PAUSED', paused_at = timezone('utc', now())
     where id = v_run.id;
    -- Cancel in-flight Assist drafts on this request.
    update public.agent_suggestions
       set status = 'cancelled', updated_at = timezone('utc', now())
     where request_id = p_request_id and status = 'pending';
    return jsonb_build_object('ok', true, 'control_state', 'PAUSED');
  end if;

  if v_action = 'resume' then
    if v_run.control_state <> 'PAUSED' then
      return jsonb_build_object('ok', false, 'code', 'bad_state', 'control_state', v_run.control_state);
    end if;
    update public.autopilot_runs
       set control_state = 'AUTOPILOT_ACTIVE', paused_at = null
     where id = v_run.id;
    return jsonb_build_object('ok', true, 'control_state', 'AUTOPILOT_ACTIVE');
  end if;

  if v_action = 'stop' then
    update public.autopilot_runs
       set control_state = 'STOPPED',
           stop_reason = 'buyer_stop',
           stopped_at = timezone('utc', now())
     where id = v_run.id;
    update public.agent_suggestions
       set status = 'cancelled', updated_at = timezone('utc', now())
     where request_id = p_request_id and status = 'pending';
    return jsonb_build_object('ok', true, 'control_state', 'STOPPED', 'stop_reason', 'buyer_stop');
  end if;

  if v_action = 'take_over_vendor' then
    if p_vendor_profile_id is null then
      raise exception 'vendor_required' using errcode = '22023';
    end if;
    update public.negotiation_sessions
       set buyer_controlled = true,
           control_note = 'buyer_takeover',
           updated_at = timezone('utc', now())
     where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id
    returning * into v_session;

    if not found then
      -- Ensure a session row so later Autopilot skips this vendor.
      perform public.negotiation_ensure_session(p_request_id, p_vendor_profile_id, null);
      update public.negotiation_sessions
         set buyer_controlled = true, control_note = 'buyer_takeover'
       where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id
      returning * into v_session;
    end if;

    update public.agent_suggestions s
       set status = 'cancelled', updated_at = timezone('utc', now())
      from public.conversations c
     where s.conversation_id = c.id
       and s.status = 'pending'
       and c.request_id = p_request_id
       and exists (
         select 1 from public.conversation_participants cp
          where cp.conversation_id = c.id and cp.vendor_profile_id = p_vendor_profile_id
       );

    select c.id into v_conv
      from public.conversations c
     where c.request_id = p_request_id and c.kind = 'buyer_vendor'
       and exists (
         select 1 from public.conversation_participants cp
          where cp.conversation_id = c.id and cp.vendor_profile_id = p_vendor_profile_id
       )
     limit 1;

    select coalesce(nullif(vp.business_name, ''), vp.display_name, 'Vendor') into v_alias
      from public.vendor_profiles vp where vp.id = p_vendor_profile_id;

    v_summary := format(
      'Summary for %s: Status %s, round %s. Their latest offer ₦%s. Last counter ₦%s. You are replying directly now. Masking still applies.',
      coalesce(v_alias, 'Vendor'),
      coalesce(v_session.state, 'OPENING'),
      coalesce(v_session.round, 0),
      to_char(round(coalesce(v_session.last_vendor_amount_minor, 0) / 100.0), 'FM999,999,999'),
      to_char(round(coalesce(v_session.last_buyer_amount_minor, 0) / 100.0), 'FM999,999,999')
    );

    -- Neutral vendor line + buyer summary (direct insert; buyer JWT cannot send as system).
    if v_conv is not null then
      -- The summary goes back to the buyer in this call's result only; the vendor reads this chat.
      insert into public.messages (
        conversation_id, sender_role, channel, direction, kind, body, status, flags
      ) values
        (v_conv, 'system', 'app', 'out', 'system', v_vendor_line, 'sent',
         '{"hub_channel":"in_app","system":"buyer_takeover"}'::jsonb);
      update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;
    end if;

    insert into public.agent_decisions (
      request_id, conversation_id, user_id, role, mode, outcome, flags, summary, metadata
    ) values (
      p_request_id, v_conv, v_uid, 'negotiator', 'autopilot', 'handoff',
      '["buyer_takeover_vendor"]'::jsonb, left(v_summary, 240),
      jsonb_build_object('vendor_profile_id', p_vendor_profile_id)
    );

    return jsonb_build_object(
      'ok', true,
      'control_state', v_run.control_state,
      'vendor_controlled', true,
      'vendor_profile_id', p_vendor_profile_id,
      'summary', v_summary,
      'vendor_line', v_vendor_line
    );
  end if;

  if v_action = 'take_over_all' then
    update public.autopilot_runs
       set control_state = 'BUYER_CONTROLLED',
           saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
             'prior_state', control_state,
             'ceiling_minor', ceiling_minor,
             'target_minor', target_minor
           )
     where id = v_run.id;

    update public.negotiation_sessions
       set buyer_controlled = true, control_note = 'buyer_takeover_all'
     where request_id = p_request_id and state not in ('AGREED', 'WITHDRAWN', 'EXPIRED');

    update public.agent_suggestions
       set status = 'cancelled', updated_at = timezone('utc', now())
     where request_id = p_request_id and status = 'pending';

    for v_conv in
      select c.id
        from public.conversations c
       where c.request_id = p_request_id and c.kind = 'buyer_vendor'
    loop
      insert into public.messages (
        conversation_id, sender_role, channel, direction, kind, body, status, flags
      ) values (
        v_conv, 'system', 'app', 'out', 'system', v_vendor_line, 'sent',
        '{"hub_channel":"in_app","system":"buyer_takeover_all"}'::jsonb
      );
      update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;
    end loop;

    return jsonb_build_object(
      'ok', true,
      'control_state', 'BUYER_CONTROLLED',
      'vendor_line', v_vendor_line,
      'message', 'You are in control of every vendor chat. Hand back any time.'
    );
  end if;

  -- hand_back
  if v_action = 'hand_back' then
    if v_run.control_state not in ('BUYER_CONTROLLED', 'PAUSED', 'STOPPED') then
      -- Also allow handing back a single vendor while request stays active.
      if p_vendor_profile_id is not null then
        update public.negotiation_sessions
           set buyer_controlled = false,
               control_note = 'hand_back',
               updated_at = timezone('utc', now())
         where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id;
        -- Refresh ceiling from current settings into saved state.
        update public.autopilot_runs
           set ceiling_minor = coalesce(
                 (public.negotiation_settings_for(p_request_id)->>'ceilingMinor')::int,
                 ceiling_minor
               ),
               target_minor = coalesce(
                 (public.negotiation_settings_for(p_request_id)->>'targetMinor')::int,
                 target_minor
               ),
               control_state = case
                 when control_state in ('STOPPED', 'ADMIN_CONTROLLED') then control_state
                 else 'AUTOPILOT_ACTIVE'
               end,
               stop_reason = case when control_state = 'STOPPED' then stop_reason else null end
         where id = v_run.id
        returning * into v_run;
        return jsonb_build_object(
          'ok', true,
          'control_state', v_run.control_state,
          'vendor_profile_id', p_vendor_profile_id,
          'handed_back_vendor', true
        );
      end if;
      return jsonb_build_object('ok', false, 'code', 'bad_state', 'control_state', v_run.control_state);
    end if;

    update public.negotiation_sessions
       set buyer_controlled = false, control_note = 'hand_back'
     where request_id = p_request_id and buyer_controlled = true;

    update public.autopilot_runs
       set control_state = 'AUTOPILOT_ACTIVE',
           ceiling_minor = coalesce(
             (public.negotiation_settings_for(p_request_id)->>'ceilingMinor')::int,
             ceiling_minor
           ),
           target_minor = coalesce(
             (public.negotiation_settings_for(p_request_id)->>'targetMinor')::int,
             target_minor
           ),
           stop_reason = null,
           stopped_at = null,
           paused_at = null,
           saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
             'handed_back_at', timezone('utc', now())
           )
     where id = v_run.id
    returning * into v_run;

    return jsonb_build_object(
      'ok', true,
      'control_state', 'AUTOPILOT_ACTIVE',
      'message', 'Autopilot resumed from your saved state with the updated ceiling.'
    );
  end if;

  return jsonb_build_object('ok', false, 'code', 'unhandled');
end;
$function$;

alter function public.conversation_send(uuid, text, text, text) rename to conversation_send_pre183;
revoke all on function public.conversation_send_pre183(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send_pre183(uuid, text, text, text) to service_role;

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
declare
  v_res jsonb := public.conversation_send_pre183(p_conversation_id, p_body, p_channel, p_sender_role);
begin
  -- A vendor's send used to return the buyer's draft and counter to the vendor.
  if coalesce(auth.role(), '') <> 'service_role' then
    v_res := v_res - 'assist' - 'autopilot';
  end if;
  return v_res;
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;
