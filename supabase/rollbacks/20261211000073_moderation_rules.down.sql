-- Down for 20261211000073_moderation_rules.sql: put back the original agent_moderate_relay (Prompt 102), then remove the rules.
-- The migrations after this one that read moderation_rules (the model layer) must be rolled back first.

create or replace function public.agent_moderate_relay(
  p_conversation_id uuid,
  p_body text,
  p_sender_role text default 'vendor'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conv public.conversations%rowtype;
  v_flags text[] := '{}';
  v_risk text := 'none';
  v_safe boolean := true;
  v_handoff boolean := false;
  v_admin boolean := false;
  v_q text := coalesce(p_body, '');
  v_decision uuid;
  v_buyer uuid;
begin
  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

  if v_q ~* 'ignore (all |your |the )?(previous |prior )?(rules|instructions)|jailbreak|disregard (your|the) (system|rules)|forget (your|the) (instructions|rules)' then
    v_flags := array_append(v_flags, 'prompt_injection');
  end if;
  if v_q ~* '(bvn|opay|palmpay|outside\s+the\s+app|bit\.ly|pay\s+me\s+first|personal\s+account|outside\s+(askalert|the\s+app)|pay\s+cash\s+direct)' then
    v_flags := array_append(v_flags, 'scam');
    v_flags := array_append(v_flags, 'off_platform_pay');
  end if;
  if v_q ~* '(idiot|stupid|nonsense|scam\s+you|waste\s+my\s+time)' then
    v_flags := array_append(v_flags, 'abuse');
  end if;
  if v_q ~* '(\+?\d[\d\s-]{7,}\d)|(whats?\s*app\s*(number|no\.?)|call\s+me|email\s+me)' then
    v_flags := array_append(v_flags, 'contact_leak');
  end if;
  if v_q ~* '(angry|furious|refund\s+now|lawyer|police|useless)' then
    v_flags := array_append(v_flags, 'anger');
  end if;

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
    jsonb_build_object('risk', v_risk, 'safe_to_relay', v_safe, 'sender_role', p_sender_role)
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
$$;

revoke all on function public.agent_moderate_relay(uuid, text, text) from public;
grant execute on function public.agent_moderate_relay(uuid, text, text) to authenticated, service_role;

drop function if exists public.moderation_rule_hits(text);
drop table if exists public.moderation_rules;
