-- Admin request page: full buyer details, "message the buyer" recorded in the buyer's in-app chat,
-- and vendor-party WhatsApp threads no longer attach to a buyer chat.
-- Down: supabase/rollbacks/20261211000064_admin_request_buyer_and_chat.down.sql

-- 1. Buyer details for the request page. Staff only; every view is written to the audit log.
create or replace function public.admin_get_request_buyer(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_out jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'user_id', p.id,
    'display_name', nullif(btrim(coalesce(p.display_name, '')), ''),
    'email', nullif(coalesce(au.email, ''), ''),
    'phone_e164', nullif(coalesce(p.phone_e164, ''), ''),
    'joined_at', p.created_at,
    'requests_total', (select count(*) from public.requests r where r.buyer_user_id = p.id),
    'whatsapp_linked', exists (select 1 from public.whatsapp_identities wi where wi.user_id = p.id)
  ) into v_out
  from public.profiles p
  left join auth.users au on au.id = p.id
  where p.id = v_r.buyer_user_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'request_buyer_viewed', 'requests', p_request_id, '{}'::jsonb);

  return coalesce(v_out, jsonb_build_object('user_id', null));
end;
$$;
revoke all on function public.admin_get_request_buyer(uuid) from public, anon;
grant execute on function public.admin_get_request_buyer(uuid) to authenticated;

-- 2. Message the buyer: keep the in-app notification AND write the message into the buyer's chat.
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

  v_conv := (public.conversation_ensure_buyer_concierge(p_request_id) ->> 'conversation_id')::uuid;
  insert into public.messages (conversation_id, sender_role, channel, direction, kind, body, flags, status)
  values (v_conv, 'admin', 'app', 'out', 'text', v_message,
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

-- 3. A thread that belongs to a vendor is never filed under a buyer's chat.
alter function public.conversation_attach_thread_message(uuid, uuid, uuid)
  rename to conversation_attach_thread_message_pre64;
revoke all on function public.conversation_attach_thread_message_pre64(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.conversation_attach_thread_message_pre64(uuid, uuid, uuid) to service_role;

create or replace function public.conversation_attach_thread_message(
  p_thread_id uuid,
  p_message_id uuid default null,
  p_identity_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.threads t where t.id = p_thread_id and t.party_role = 'vendor') then
    return jsonb_build_object('ok', false, 'reason', 'vendor_thread');
  end if;
  return public.conversation_attach_thread_message_pre64(p_thread_id, p_message_id, p_identity_id);
end;
$$;
revoke all on function public.conversation_attach_thread_message(uuid, uuid, uuid) from public, anon;
grant execute on function public.conversation_attach_thread_message(uuid, uuid, uuid) to service_role;

-- Move vendor-thread messages already filed under a buyer chat back out of it.
update public.messages m
   set conversation_id = null
  from public.threads t, public.conversations c
 where t.id = m.thread_id
   and t.party_role = 'vendor'
   and c.id = m.conversation_id
   and c.kind = 'buyer_concierge';

-- 4. Mode tag. One WhatsApp number can be a buyer and a vendor. A message handled as a vendor's is tagged
--    'vendor' and never filed under a buyer chat; the WhatsApp desk still sees it by thread.
alter table public.messages add column if not exists party_mode text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'messages_party_mode_check') then
    alter table public.messages add constraint messages_party_mode_check
      check (party_mode is null or party_mode in ('vendor'));
  end if;
end $$;

create or replace function public.messages_keep_vendor_mode_out_of_buyer_chat()
returns trigger
language plpgsql
as $$
begin
  if new.party_mode = 'vendor' and new.conversation_id is not null
     and exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_concierge') then
    new.conversation_id := null;
  end if;
  return new;
end;
$$;

drop trigger if exists messages_vendor_mode_guard on public.messages;
create trigger messages_vendor_mode_guard
before insert or update of conversation_id, party_mode on public.messages
for each row execute function public.messages_keep_vendor_mode_out_of_buyer_chat();
