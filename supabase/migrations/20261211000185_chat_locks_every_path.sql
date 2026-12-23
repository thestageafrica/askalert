-- =============================================================================
-- Finding G: an open dispute and a read-only chat hold for server callers too. One shared check, used by
-- conversation_send (app chat, and so the WhatsApp reply) and by the outbound relay.
-- Down: supabase/rollbacks/20261211000185_chat_locks_every_path.down.sql
-- =============================================================================

-- 'open' | 'free' | 'chat_locked' | 'chat_closed' | 'chat_restricted', for one side of one chat.
create or replace function public.conversation_chat_block(p_conversation_id uuid, p_role text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.conversations;
  v_booking uuid;
  v_rule text;
begin
  if coalesce(p_role, '') not in ('buyer', 'vendor', 'agent', 'bot') then return null; end if;
  select * into c from public.conversations where id = p_conversation_id;
  if not found or c.kind <> 'buyer_vendor' or c.request_id is null then return null; end if;
  select bk.id into v_booking
    from public.bookings bk join public.missions m on m.id = bk.mission_id
   where m.request_id = c.request_id
     and exists (select 1 from public.conversation_participants cp
                  where cp.conversation_id = c.id and cp.vendor_profile_id = bk.vendor_profile_id and cp.role = 'vendor')
   order by bk.created_at desc limit 1;
  if v_booking is null then return null; end if;
  -- The assistant writes for the buyer.
  v_rule := public.booking_chat_rule(v_booking, case when p_role = 'vendor' then 'vendor' else 'buyer' end);
  return case v_rule when 'locked' then 'chat_locked' when 'read_only' then 'chat_closed' when 'templated' then 'chat_restricted' end;
end;
$$;
revoke all on function public.conversation_chat_block(uuid, text) from public, anon, authenticated;
grant execute on function public.conversation_chat_block(uuid, text) to service_role;

alter function public.conversation_send(uuid, text, text, text) rename to conversation_send_pre185;
revoke all on function public.conversation_send_pre185(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send_pre185(uuid, text, text, text) to service_role;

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
  v_role text := p_sender_role;
  v_block text;
begin
  if v_role is null then
    select cp.role into v_role
      from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
     where cp.conversation_id = p_conversation_id and (cp.user_id = v_uid or vp.user_id = v_uid)
     order by case cp.role when 'admin' then 1 when 'buyer' then 2 when 'vendor' then 3 else 4 end
     limit 1;
  end if;
  v_block := public.conversation_chat_block(p_conversation_id, v_role);
  if v_block is not null then
    raise exception '%', v_block using errcode = '22023';
  end if;
  return public.conversation_send_pre185(p_conversation_id, p_body, p_channel, p_sender_role);
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

alter function public.conversation_notify_relay(uuid, uuid, text, text, boolean) rename to conversation_notify_relay_pre185;
revoke all on function public.conversation_notify_relay_pre185(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.conversation_notify_relay_pre185(uuid, uuid, text, text, boolean) to service_role;

create or replace function public.conversation_notify_relay(
  p_conversation_id uuid, p_message_id uuid, p_sender_role text, p_body text, p_filtered boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_block text := public.conversation_chat_block(p_conversation_id, p_sender_role);
begin
  if v_block is not null then
    return jsonb_build_object('ok', false, 'reason', v_block);
  end if;
  return public.conversation_notify_relay_pre185(p_conversation_id, p_message_id, p_sender_role, p_body, p_filtered);
end;
$$;
revoke all on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) to service_role;
