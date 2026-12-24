-- Rollback of migration 247: the functions of migrations 073, 221 and 213.

create or replace function public.agent_moderate_relay(
  p_conversation_id uuid,
  p_body text,
  p_sender_role text default 'vendor'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_conv public.conversations%rowtype;
  v_flags text[] := '{}';
  v_risk text := 'none';
  v_safe boolean := true;
  v_handoff boolean := false;
  v_admin boolean := false;
  v_hits jsonb;
  v_decision uuid;
  v_buyer uuid;
begin
  -- Called from conversation_send (authenticated participants) and service_role jobs.
  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

  v_hits := public.moderation_rule_hits(p_body);
  select coalesce(array_agg(f), '{}') into v_flags from jsonb_array_elements_text(v_hits->'flags') f;

  if 'prompt_injection' = any(v_flags) or 'scam' = any(v_flags) then
    v_risk := 'high';
    v_safe := false;
    v_handoff := true;
    v_admin := true;
  elsif 'abuse' = any(v_flags) or 'contact_leak' = any(v_flags) then
    v_risk := 'medium';
    v_safe := not ('contact_leak' = any(v_flags));
  elsif array_length(v_flags, 1) is not null then
    v_risk := 'low';
  end if;

  if 'anger' = any(v_flags) then
    v_handoff := true;
  end if;

  select r.buyer_user_id into v_buyer
    from public.requests r
   where r.id = v_conv.request_id;

  v_decision := public.agent_record_decision(
    'moderator',
    case when v_safe then 'replied' else 'blocked' end,
    v_conv.request_id,
    p_conversation_id,
    v_buyer,
    null,
    'rules',
    0, 0,
    to_jsonb(v_flags),
    left(format('Moderated %s · risk %s', coalesce(p_sender_role, 'unknown'), v_risk), 240),
    jsonb_build_object('risk', v_risk, 'safe_to_relay', v_safe, 'sender_role', p_sender_role, 'rules', v_hits->'rules')
  );

  return jsonb_build_object(
    'ok', true,
    'risk', v_risk,
    'flags', to_jsonb(v_flags),
    'safe_to_relay', v_safe,
    'handoff_recommended', v_handoff,
    'admin_alert', v_admin,
    'decision_id', v_decision
  );
end;
$fn$;

create or replace function public.moderation_claim_pending(p_message_id uuid default null, p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_out jsonb;
begin
  with picked as (
    select r.id from public.moderation_reviews r
     where r.state in ('pending_model', 'shadow_pending')
       and (r.claimed_at is null or r.claimed_at < timezone('utc', now()) - interval '60 seconds')
       and (p_message_id is null or r.message_id = p_message_id)
     order by r.created_at
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ), upd as (
    update public.moderation_reviews r
       set claimed_at = timezone('utc', now()), attempts = r.attempts + 1
      from picked where r.id = picked.id
    returning r.id, r.message_id, r.conversation_id, r.sender_role,
      -- Test mode keeps no copy: the text is read from the message itself.
      coalesce(r.held_body, (select m.body from public.messages m where m.id = r.message_id)) as held_body,
      r.attempts, r.mode_at_send
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'review_id', id, 'message_id', message_id, 'conversation_id', conversation_id, 'sender_role', sender_role,
           'body', case when exists (select 1 from public.messages m where m.id = upd.message_id and m.flags ? 'phone_shared')
                        -- Allowed after payment, so the checker does not judge it.
                        then public.relay_hide_allowed_phones(coalesce(held_body, ''))
                        else coalesce(held_body, '') end, 'attempts', attempts, 'mode', mode_at_send)), '[]'::jsonb)
    into v_out from upd;
  return v_out;
end;
$$;

create or replace function public.moderation_model_result(p_review_id uuid, p_action text, p_flags text[], p_code text, p_score numeric default null, p_model text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.moderation_reviews;
  v_res jsonb := jsonb_build_object('ok', true);
begin
  if p_action not in ('allow', 'block', 'review') then
    raise exception 'invalid_action';
  end if;
  select * into r from public.moderation_reviews where id = p_review_id for update;
  if r.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  update public.moderation_reviews set model_action = p_action, flags = coalesce(p_flags, '{}'), reason_code = left(p_code, 60) where id = r.id;
  if r.state in ('pending_model', 'shadow_pending') then
    perform public.moderation_record_verdict(r.message_id, public.moderation_category(p_action, p_flags), p_score, r.mode_at_send, p_code, p_model);
  end if;

  if r.state = 'shadow_pending' then
    update public.moderation_reviews set state = 'shadow_done', held_body = null, decided_at = timezone('utc', now()) where id = r.id;
    if p_action <> 'allow' then
      -- The rules let it through but the model would not have: worth a look while measuring.
      begin
        perform public.notify_admins('system', 'Message checker disagreed with the rules',
          'In test mode the checker would not have delivered a message the rules delivered. Review the counts in Messages under review.',
          'moderation_review', r.id::text, '/messages-review/', 'mod_shadow:' || to_char(timezone('utc', now()), 'YYYYMMDDHH24'), 'role', 'info', 'admin_operations');
      exception when others then null;
      end;
    end if;
    return v_res;
  end if;

  if r.state <> 'pending_model' then
    return jsonb_build_object('ok', false, 'error', 'not_waiting');
  end if;
  if p_action = 'allow' and coalesce(array_length(p_flags, 1), 0) = 0 then
    return public.moderation_release(r.id, 'model');
  elsif p_action = 'block' then
    v_res := public.moderation_block(r.id, 'model');
    begin
      perform public.notify_admins('system', 'A chat message was stopped',
        'The checker stopped a message for breaking the chat rules (' || array_to_string(coalesce(p_flags, '{}'), ', ') || ').',
        'moderation_review', r.id::text, '/messages-review/', 'mod_block:' || r.id::text, 'role', 'warn', 'admin_support');
    exception when others then null;
    end;
    return v_res;
  end if;
  perform public.moderation_to_person(r.id, coalesce(p_code, 'model_review'));
  return jsonb_build_object('ok', true, 'state', 'needs_person');
end;
$$;
