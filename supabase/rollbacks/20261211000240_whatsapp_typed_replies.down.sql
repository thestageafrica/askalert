-- Rollback for 20261211000240_whatsapp_typed_replies.sql: the relay as migration 89 left it, no cancel.
drop function if exists public.whatsapp_relay_cancel(uuid, uuid);

create or replace function public.whatsapp_relay_inbound(
  p_identity_id uuid,
  p_body text,
  p_context_wamid text default null,
  p_conversation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
  v_is_vendor boolean;
  v_conv uuid := p_conversation_id;
  v_source text := 'reply_tap';
  v_lead public.vendor_leads;
  v_ptr public.whatsapp_active_chat;
  v_opts jsonb;
  v_role text;
  v_sent jsonb;
  v_status text;
  v_delivery text;
  v_msg uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select wi.user_id into v_user from public.whatsapp_identities wi where wi.id = p_identity_id;
  v_is_vendor := exists (select 1 from public.vendor_whatsapp_links l where l.identity_id = p_identity_id)
              or exists (select 1 from public.vendor_profiles vp where v_user is not null and vp.user_id = v_user);

  -- An explicit target always wins: the message they swiped to reply to.
  if v_conv is null and p_context_wamid is not null then
    select (o.payload->>'conversationId')::uuid into v_conv
      from public.whatsapp_outbox o
     where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid and o.idempotency_key like 'relay:%';
    if v_conv is not null then
      v_source := 'swipe';
    else
      -- Or a new-lead alert: that lead's chat, or a request for the caller to open one.
      select l.* into v_lead
        from public.whatsapp_outbox o
        join public.vendor_leads l on o.idempotency_key = 'vendor-lead:' || l.id::text
       where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid;
      if found then
        select c.id into v_conv
          from public.conversations c
          join public.conversation_participants cp
            on cp.conversation_id = c.id and cp.role = 'vendor' and cp.vendor_profile_id = v_lead.vendor_profile_id
         where c.request_id = v_lead.request_id and c.kind = 'buyer_vendor'
         limit 1;
        if v_conv is null then
          return jsonb_build_object('status', 'lead', 'role', 'vendor', 'is_vendor', true, 'lead_id', v_lead.id);
        end if;
        v_source := 'swipe';
      end if;
    end if;
  end if;

  -- A chat message between a buyer and a vendor is human to human: a thread a team member holds does not stop it.

  -- No explicit target: the active chat, while the counterpart's last message is under 72 hours old.
  if v_conv is null then
    select * into v_ptr from public.whatsapp_active_chat a where a.identity_id = p_identity_id;
    if found and v_ptr.counterpart_at > timezone('utc', now()) - interval '72 hours'
       and public.whatsapp_chat_role(p_identity_id, v_ptr.conversation_id) is not null then
      v_conv := v_ptr.conversation_id;
      -- Two or more chats heard from within 30 minutes of each other: do not guess.
      if v_ptr.source = 'delivered' then
        select coalesce(jsonb_agg(jsonb_build_object(
                 'conversation_id', d.cid,
                 'title', public.whatsapp_chat_title(d.cid, public.whatsapp_chat_role(p_identity_id, d.cid))) order by d.at desc), '[]'::jsonb)
          into v_opts
          from (
            select (o.payload->>'conversationId')::uuid as cid, max(o.created_at) as at
              from public.whatsapp_outbox o
             where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
               and o.payload->>'conversationId' is not null
               and o.status not in ('failed', 'skipped')
               and o.created_at > timezone('utc', now()) - interval '72 hours'
             group by 1
          ) d
         where public.whatsapp_chat_role(p_identity_id, d.cid) is not null
           and abs(extract(epoch from (d.at - v_ptr.counterpart_at))) <= 1800;
        if jsonb_array_length(v_opts) > 1 then
          return jsonb_build_object('status', 'ask', 'is_vendor', v_is_vendor,
            'options', (select jsonb_agg(e) from (select e from jsonb_array_elements(v_opts) e limit 10) x));
        end if;
      end if;
    end if;
  end if;

  if v_conv is null then
    return jsonb_build_object('status', 'none', 'is_vendor', v_is_vendor);
  end if;

  v_role := public.whatsapp_chat_role(p_identity_id, v_conv);
  if v_role is null then
    return jsonb_build_object('status', 'closed');
  end if;

  -- A reply typed on WhatsApp is inside the sender's open 24-hour window and is not metered for a vendor (Vendor Free
  -- included), on the sending leg or the delivery leg. A plan can still refuse a buyer; the processor says so plainly.
  perform set_config('askalert.wa_reply_unmetered', 'on', true);
  begin
    v_sent := public.conversation_send(v_conv, p_body, 'whatsapp', v_role);
  exception when others then
    return jsonb_build_object('status', 'failed', 'role', v_role, 'conversation_id', v_conv, 'error', case
      when sqlerrm like '%plan_limit_reached%' then 'plan_limit_reached'
      when sqlerrm like '%rate_limited%' then 'rate_limited'
      else 'send_failed' end);
  end;
  if coalesce((v_sent->>'ok')::boolean, true) is not true then
    return jsonb_build_object('status', case when v_sent->>'error' = 'moderator_blocked' then 'refused' else 'failed' end,
      'role', v_role, 'conversation_id', v_conv, 'error', v_sent->>'error');
  end if;

  -- An explicit choice becomes the active chat.
  if p_conversation_id is not null or v_source = 'swipe' then
    perform public.whatsapp_set_active_chat(p_identity_id, v_conv, case when p_conversation_id is not null then 'pick' else 'swipe' end);
  end if;

  -- How it was delivered: on the counterpart's WhatsApp, in the app only (no open window), or still being checked.
  v_msg := nullif(v_sent->>'message_id', '')::uuid;
  select m.status into v_status from public.messages m where m.id = v_msg;
  v_delivery := case
    when v_status in ('under_review') then 'review'
    when coalesce((v_sent->'notify'->'whatsapp'->>'ok')::boolean, false) then 'whatsapp'
    else 'app' end;
  return jsonb_build_object('status', 'sent', 'role', v_role, 'conversation_id', v_conv, 'delivery', v_delivery,
    'title', public.whatsapp_chat_title(v_conv, v_role),
    'filtered', coalesce((v_sent->>'filtered')::boolean, false));
end;
$$;
revoke all on function public.whatsapp_relay_inbound(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;
revoke all on function public.whatsapp_relay_inbound(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;

