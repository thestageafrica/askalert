-- Staff message to a buyer carries the request reference; the buyer's replies reach the admin request page and bell.
-- Down: supabase/rollbacks/20261211000065_request_chat_admin_view.down.sql

create or replace function public.admin_message_request_buyer(p_request_id uuid, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_message text := trim(coalesce(p_message, ''));
  v_conv uuid;
  v_ref text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if length(v_message) < 5 then
    raise exception 'message_required' using errcode = '22023';
  end if;
  if length(v_message) > 1000 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;
  if public.redact_contact_text(v_message) <> v_message then
    raise exception 'message_has_contact_details' using errcode = '22023';
  end if;

  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  if v_r.buyer_user_id is null or v_r.request_source = 'whatsapp' then
    raise exception 'use_desk' using errcode = '22023';
  end if;

  v_ref := coalesce(nullif(btrim(v_r.request_ref), ''), 'your request');
  v_conv := (public.conversation_ensure_buyer_concierge(p_request_id) ->> 'conversation_id')::uuid;
  insert into public.messages (conversation_id, sender_role, channel, direction, kind, body, flags, status)
  values (v_conv, 'admin', 'app', 'out', 'text', 'Re: request ' || v_ref || chr(10) || v_message,
          jsonb_build_object('hub_channel', 'in_app', 'sender_role', 'admin', 'from_staff', true), 'received');
  update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (v_r.buyer_user_id::text, 'admin_message', 'A message about your request', v_message,
          '/app/chat/open/?id=' || v_conv::text,
          jsonb_build_object('request_id', p_request_id, 'conversation_id', v_conv));

  perform public.request_admin_record(p_request_id, 'message_buyer', 'done', '',
    jsonb_build_object('channel', 'in_app', 'length', length(v_message)));
  return jsonb_build_object('ok', true, 'channel', 'in_app', 'conversation_id', v_conv);
end;
$$;

-- The conversation with the buyer, for the request page.
create or replace function public.admin_request_chat(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_conv uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select c.id into v_conv from public.conversations c
   where c.request_id = p_request_id and c.kind = 'buyer_concierge' limit 1;
  if v_conv is null then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id, 'role', m.sender_role, 'body', m.body, 'channel', m.channel, 'created_at', m.created_at
    ) order by m.seq)
    from public.messages m
    where m.conversation_id = v_conv and m.sender_role in ('buyer', 'admin', 'agent', 'bot', 'system')
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_request_chat(uuid) from public, anon;
grant execute on function public.admin_request_chat(uuid) to authenticated;

-- A buyer who answers a staff message is waiting on the team: tell the admin bell.
create or replace function public.notify_admins_buyer_reply()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.conversations;
  v_ref text;
begin
  if new.sender_role <> 'buyer' or new.conversation_id is null then
    return new;
  end if;
  select * into v_c from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_concierge';
  if not found then
    return new;
  end if;
  if not exists (select 1 from public.messages m where m.conversation_id = new.conversation_id and m.sender_role = 'admin') then
    return new;
  end if;
  select r.request_ref into v_ref from public.requests r where r.id = v_c.request_id;
  perform public.notify_admins(
    'inbound_waiting', 'A buyer replied to the team',
    'Buyer reply on request ' || coalesce(v_ref, ''),
    'request', v_c.request_id::text, '/requests/detail/?id=' || v_c.request_id::text,
    'buyer-reply:' || v_c.id::text || ':' || to_char(timezone('utc', now()), 'YYYYMMDDHH24'),
    'all', 'info'
  );
  return new;
end;
$$;
drop trigger if exists messages_notify_admins_buyer_reply on public.messages;
create trigger messages_notify_admins_buyer_reply
after insert on public.messages
for each row execute function public.notify_admins_buyer_reply();
