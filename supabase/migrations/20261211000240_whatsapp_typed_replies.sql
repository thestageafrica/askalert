-- WhatsApp typed replies and the undo button.
--   * A buyer with more than one open vendor chat is asked which one when they type without replying to a message.
--   * The relay says which message it sent, and whatsapp_relay_cancel takes it back within 2 minutes while it has not
--     left for the other phone. The message stays in the database, detached from the chat and flagged.
-- Down: supabase/rollbacks/20261211000240_whatsapp_typed_replies.down.sql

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

  -- No explicit target. A buyer with more than one open vendor chat is always asked which one, never guessed.
  -- A chat is open on this phone while a message of it reached the phone, or it was chosen, in the last 72 hours.
  if v_conv is null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'conversation_id', d.cid, 'role', public.whatsapp_chat_role(p_identity_id, d.cid),
             'title', public.whatsapp_chat_title(d.cid, public.whatsapp_chat_role(p_identity_id, d.cid))) order by d.at desc), '[]'::jsonb)
      into v_opts
      from (
        select x.cid, max(x.at) as at
          from (
            select (o.payload->>'conversationId')::uuid as cid, o.created_at as at
              from public.whatsapp_outbox o
             where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
               and o.payload->>'conversationId' is not null
               and o.status not in ('failed', 'skipped')
               and o.created_at > timezone('utc', now()) - interval '72 hours'
            union all
            select a.conversation_id, a.counterpart_at
              from public.whatsapp_active_chat a
             where a.identity_id = p_identity_id
               and a.counterpart_at > timezone('utc', now()) - interval '72 hours'
          ) x
         group by x.cid
      ) d
     where public.whatsapp_chat_role(p_identity_id, d.cid) is not null;

    if exists (select 1 from jsonb_array_elements(v_opts) e where e->>'role' = 'buyer') then
      if jsonb_array_length(v_opts) > 1 then
        return jsonb_build_object('status', 'ask', 'is_vendor', v_is_vendor,
          'options', (select jsonb_agg(e - 'role') from (select e from jsonb_array_elements(v_opts) e limit 10) y));
      end if;
      v_conv := (v_opts->0->>'conversation_id')::uuid;
    end if;
  end if;

  -- A vendor's side keeps the active chat, and is asked only when two buyers wrote within 30 minutes.
  if v_conv is null then
    select * into v_ptr from public.whatsapp_active_chat a where a.identity_id = p_identity_id;
    if found and v_ptr.counterpart_at > timezone('utc', now()) - interval '72 hours'
       and public.whatsapp_chat_role(p_identity_id, v_ptr.conversation_id) is not null then
      v_conv := v_ptr.conversation_id;
      if v_ptr.source = 'delivered' then
        select coalesce(jsonb_agg(e - 'role'), '[]'::jsonb)
          into v_opts
          from jsonb_array_elements(v_opts) e
         where exists (
           select 1 from public.whatsapp_outbox o
            where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
              and o.payload->>'conversationId' = e->>'conversation_id'
              and abs(extract(epoch from (o.created_at - v_ptr.counterpart_at))) <= 1800);
        if jsonb_array_length(v_opts) > 1 then
          return jsonb_build_object('status', 'ask', 'is_vendor', v_is_vendor,
            'options', (select jsonb_agg(e) from (select e from jsonb_array_elements(v_opts) e limit 10) y));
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
  return jsonb_build_object('status', 'sent', 'role', v_role, 'conversation_id', v_conv, 'message_id', v_msg, 'delivery', v_delivery,
    'title', public.whatsapp_chat_title(v_conv, v_role),
    'filtered', coalesce((v_sent->>'filtered')::boolean, false));
end;
$$;
revoke all on function public.whatsapp_relay_inbound(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;
revoke all on function public.whatsapp_relay_inbound(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;

create or replace function public.whatsapp_relay_cancel(p_identity_id uuid, p_message_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg public.messages;
  v_out public.whatsapp_outbox;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select * into v_msg from public.messages m where m.id = p_message_id for update;
  if not found or v_msg.channel <> 'whatsapp' then
    return 'not_found';
  end if;
  -- Only the side that sent it, and only from a phone of that side.
  if public.whatsapp_chat_role(p_identity_id, coalesce(v_msg.conversation_id, (v_msg.flags->>'cancelled_from')::uuid))
     is distinct from v_msg.sender_role then
    return 'not_found';
  end if;
  if v_msg.flags ? 'cancelled_from' then
    return 'already';
  end if;
  if v_msg.delivered_at is not null or v_msg.read_at is not null or v_msg.status in ('delivered', 'read') then
    return 'delivered';
  end if;
  if v_msg.created_at < timezone('utc', now()) - interval '2 minutes' or v_msg.status in ('under_review', 'review_blocked') then
    return 'too_late';
  end if;
  select * into v_out from public.whatsapp_outbox o where o.idempotency_key = 'relay:' || v_msg.id::text for update;
  if found then
    if v_out.status in ('sending', 'sent') then
      return 'sent';
    end if;
    update public.whatsapp_outbox set status = 'skipped', error_code = 'sender_cancelled' where id = v_out.id;
  end if;
  update public.messages
     set flags = flags || jsonb_build_object('cancelled_from', v_msg.conversation_id), conversation_id = null
   where id = v_msg.id;
  return 'cancelled';
end;
$$;
revoke all on function public.whatsapp_relay_cancel(uuid, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_cancel(uuid, uuid) to service_role;
