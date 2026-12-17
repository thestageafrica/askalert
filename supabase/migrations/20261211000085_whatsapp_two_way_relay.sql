-- Two-way chat over WhatsApp.
--   * A relayed message carries a Reply button and a full link; a lead alert no longer shows the internal "lead:..." reference.
--   * whatsapp_relay_inbound: a typed WhatsApp reply goes to the right buyer and vendor chat (the Reply button, the
--     swiped message, or the latest open question), through conversation_send, so the same rules apply as in the web chat.
-- Down: supabase/rollbacks/20261211000085_whatsapp_two_way_relay.down.sql

create or replace function public.whatsapp_outbox_shape()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site text := 'https://www.askalert.com';
  v_body text;
begin
  if new.idempotency_key like 'relay:%' and new.payload->>'conversationId' is not null then
    v_body := regexp_replace(new.payload->>'body', '(Reply here or open the app|Open chat): /', E'Tap Reply, or open the chat:\n' || v_site || '/');
    new.payload := new.payload || jsonb_build_object(
      'kind', 'interactive_buttons',
      'body', v_body,
      'buttons', jsonb_build_array(jsonb_build_object('id', 'relay:reply:' || (new.payload->>'conversationId'), 'title', 'Reply'))
    );
  elsif new.idempotency_key like 'vendor-lead:%' and new.payload ? 'body' then
    new.payload := jsonb_set(new.payload, '{body}', to_jsonb(regexp_replace(new.payload->>'body', '\nRef: lead:[^\n]*', '', 'i')));
  end if;
  return new;
end;
$$;
drop trigger if exists whatsapp_outbox_shape on public.whatsapp_outbox;
create trigger whatsapp_outbox_shape
  before insert or update of payload on public.whatsapp_outbox
  for each row execute function public.whatsapp_outbox_shape();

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
  v_vendors uuid[];
  v_conv uuid := p_conversation_id;
  v_role text;
  v_sent jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select wi.user_id into v_user from public.whatsapp_identities wi where wi.id = p_identity_id;
  select coalesce(array_agg(x.id), '{}') into v_vendors from (
    select l.vendor_profile_id as id from public.vendor_whatsapp_links l where l.identity_id = p_identity_id
    union
    select vp.id from public.vendor_profiles vp where v_user is not null and vp.user_id = v_user
  ) x;

  -- The message they swiped to reply to.
  if v_conv is null and p_context_wamid is not null then
    select (o.payload->>'conversationId')::uuid into v_conv
      from public.whatsapp_outbox o
     where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid and o.idempotency_key like 'relay:%';
  end if;

  -- Otherwise the latest chat that reached this phone and is waiting for them (or that they answered just now).
  if v_conv is null then
    select (o.payload->>'conversationId')::uuid into v_conv
      from public.whatsapp_outbox o
      join lateral (
        select m.sender_role, m.created_at from public.messages m
         where m.conversation_id = (o.payload->>'conversationId')::uuid and m.sender_role in ('buyer', 'vendor')
         order by m.seq desc limit 1
      ) last on true
     where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
       and o.created_at > timezone('utc', now()) - interval '72 hours'
       and (
         last.sender_role <> case when exists (
           select 1 from public.conversation_participants cp
            where cp.conversation_id = (o.payload->>'conversationId')::uuid and cp.role = 'vendor' and cp.vendor_profile_id = any(v_vendors)
         ) then 'vendor' else 'buyer' end
         or last.created_at > timezone('utc', now()) - interval '30 minutes'
       )
     order by o.created_at desc
     limit 1;
  end if;

  if v_conv is null then
    return jsonb_build_object('status', 'none', 'is_vendor', cardinality(v_vendors) > 0);
  end if;

  -- Which side of that chat this phone is. Anyone else gets nothing.
  select cp.role into v_role
    from public.conversation_participants cp
    join public.conversations c on c.id = cp.conversation_id and c.kind = 'buyer_vendor'
    left join public.requests r on r.id = c.request_id
   where cp.conversation_id = v_conv
     and ((cp.role = 'vendor' and cp.vendor_profile_id = any(v_vendors))
       or (cp.role = 'buyer' and (cp.user_id = v_user or cp.whatsapp_identity_id = p_identity_id or r.whatsapp_identity_id = p_identity_id)))
   order by case cp.role when 'buyer' then 1 else 2 end
   limit 1;
  if v_role is null then
    return jsonb_build_object('status', 'closed');
  end if;

  begin
    v_sent := public.conversation_send(v_conv, p_body, 'whatsapp', v_role);
  exception when others then
    return jsonb_build_object('status', 'failed', 'role', v_role, 'error', case
      when sqlerrm like '%plan_limit_reached%' then 'plan_limit_reached'
      when sqlerrm like '%rate_limited%' then 'rate_limited'
      else 'send_failed' end);
  end;
  if coalesce((v_sent->>'ok')::boolean, true) is not true then
    return jsonb_build_object('status', case when v_sent->>'error' = 'moderator_blocked' then 'refused' else 'failed' end,
      'role', v_role, 'error', v_sent->>'error');
  end if;
  return jsonb_build_object('status', 'sent', 'role', v_role, 'filtered', coalesce((v_sent->>'filtered')::boolean, false));
end;
$$;
revoke all on function public.whatsapp_relay_inbound(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;
