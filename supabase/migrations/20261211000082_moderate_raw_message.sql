-- Fix: the chat send path checked the MASKED text against the moderation rules, so a rule that needs the digits never matched.
-- Found by a manual production test: "Pay the rent to my account 0123456789" was delivered as "... account [number hidden]".
-- conversation_send masks the body first (conversation_hub_mask_body) and only then calls agent_moderate_relay, so
-- ofp-account-digits (migration 75) saw "[number hidden]". The unmasked text is the one that must be judged.
-- This wrapper judges the raw text first, with the same condition conversation_send uses to refuse (high risk, scam or
-- injection), and returns the same refusal: {"ok": false, "error": "moderator_blocked"}. A refused message is refused before
-- the allowance is used, as before. Everything else goes on to the existing path unchanged.
-- Also: when the mask rules replace more than one piece of a message, neighbouring placeholders become one
-- ("[contact hidden]" instead of "[contact hidden], [contact hidden]" or "[contact hidden] [number hidden]").
-- Down: supabase/rollbacks/20261211000082_moderate_raw_message.down.sql

alter function public.conversation_send(uuid, text, text, text) rename to conversation_send_pre82;
revoke all on function public.conversation_send_pre82(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send_pre82(uuid, text, text, text) to service_role;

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
  v_uid uuid := auth.uid();
  v_kind text;
  v_role text;
  v_hits jsonb;
  v_mod jsonb;
begin
  select c.kind into v_kind from public.conversations c where c.id = p_conversation_id;
  if v_kind = 'buyer_vendor' and p_body is not null then
    -- The sender's role, found the way conversation_send finds it.
    if p_sender_role is not null then
      if coalesce(auth.role(), '') = 'service_role' then
        v_role := p_sender_role;
      end if;
    else
      select cp.role into v_role
        from public.conversation_participants cp
        left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
       where cp.conversation_id = p_conversation_id
         and (cp.user_id = v_uid or vp.user_id = v_uid)
       order by case cp.role when 'admin' then 1 when 'buyer' then 2 when 'vendor' then 3 else 4 end
       limit 1;
    end if;
    if v_role in ('buyer', 'vendor') then
      v_hits := public.moderation_rule_hits(p_body);
      if (v_hits->'flags') @> '"scam"'::jsonb or (v_hits->'flags') @> '"prompt_injection"'::jsonb then
        v_mod := public.agent_moderate_relay(p_conversation_id, p_body, v_role);
        if coalesce((v_mod->>'safe_to_relay')::boolean, true) is not true and coalesce(v_mod->>'risk', '') = 'high' then
          return jsonb_build_object('ok', false, 'error', 'moderator_blocked', 'moderator', v_mod);
        end if;
      end if;
    end if;
  end if;
  return public.conversation_send_pre82(p_conversation_id, p_body, p_channel, p_sender_role);
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

-- The mask rules (migration 78), with neighbouring placeholders made one.
create or replace function public.moderation_mask_by_rules(p_text text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out text := coalesce(p_text, '');
  r record;
begin
  for r in select pattern from public.moderation_mask_rules where active order by id loop
    v_out := regexp_replace(v_out, r.pattern, '[contact hidden]', 'gi');
  end loop;
  -- One placeholder for what sits next to another one.
  v_out := regexp_replace(v_out, '\[contact hidden\](?:[ ,.;:-]*\[(?:contact|number|link) hidden\])+', '[contact hidden]', 'g');
  v_out := regexp_replace(v_out, '\[(?:number|link) hidden\](?:[ ,.;:-]*\[contact hidden\])+', '[contact hidden]', 'g');
  return v_out;
end;
$$;
revoke all on function public.moderation_mask_by_rules(text) from public, anon;
grant execute on function public.moderation_mask_by_rules(text) to authenticated, service_role;
