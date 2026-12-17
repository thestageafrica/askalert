-- Photos in the buyer and vendor chat.
-- A photo is uploaded to a private bucket, sent as a chat message, and virus-scanned. The other
-- side can open it only after the scan says it is clean. The sender sees their own photo while it
-- is checked. A refused photo is shown to nobody.
-- Down: supabase/rollbacks/20261211000070_chat_photos.down.sql

create table if not exists public.chat_attachments (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  message_id       uuid references public.messages (id) on delete cascade,
  uploader_user_id uuid not null,
  storage_path     text not null unique,
  status           text not null default 'pending'
                     check (status in ('pending', 'scanning', 'clean', 'rejected', 'not_scanned')),
  created_at       timestamptz not null default timezone('utc', now())
);
create index if not exists chat_attachments_conversation_idx on public.chat_attachments (conversation_id, created_at);
create index if not exists chat_attachments_message_idx on public.chat_attachments (message_id);
alter table public.chat_attachments enable row level security;
revoke all on public.chat_attachments from anon, authenticated;
grant select, insert, update, delete on public.chat_attachments to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-media', 'chat-media', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false;

create or replace function public.can_upload_chat_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.chat_attachments a
                  where a.storage_path = p_name and a.status = 'pending' and a.uploader_user_id = auth.uid());
$$;
revoke all on function public.can_upload_chat_file(text) from public, anon;
grant execute on function public.can_upload_chat_file(text) to authenticated, service_role;

-- Who may open a file: everyone in the chat once it is clean; the sender while it is checked;
-- staff for a clean file or one that could not be scanned. A refused file is shown to nobody.
create or replace function public.chat_attachment_visible(a public.chat_attachments)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when a.status = 'rejected' or a.status = 'pending' then false
    when a.uploader_user_id = auth.uid() then true
    when a.status = 'clean' then public.conversation_user_is_participant(a.conversation_id)
    when a.status = 'not_scanned' then public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
    else false
  end;
$$;
revoke all on function public.chat_attachment_visible(public.chat_attachments) from public, anon;
grant execute on function public.chat_attachment_visible(public.chat_attachments) to authenticated, service_role;

create or replace function public.can_view_chat_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.chat_attachments a
                  where a.storage_path = p_name and public.chat_attachment_visible(a));
$$;
revoke all on function public.can_view_chat_file(text) from public, anon;
grant execute on function public.can_view_chat_file(text) to authenticated, service_role;

drop policy if exists chat_media_insert on storage.objects;
create policy chat_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-media' and public.can_upload_chat_file(name));
drop policy if exists chat_media_select on storage.objects;
create policy chat_media_select on storage.objects for select to authenticated
  using (bucket_id = 'chat-media' and public.can_view_chat_file(name));

-- Step 1: ask for a place to put the photo.
create or replace function public.chat_start_photo(p_conversation_id uuid, p_content_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_ext  text := case p_content_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
  v_id   uuid := gen_random_uuid();
  v_path text;
begin
  if v_uid is null then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not public.conversation_user_is_participant(p_conversation_id) or public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_ext is null then
    raise exception 'photo_type' using errcode = '22023';
  end if;
  if (select count(*) from public.chat_attachments a
       where a.uploader_user_id = v_uid and a.created_at > timezone('utc', now()) - interval '1 hour') >= 10 then
    raise exception 'photo_rate_limited' using errcode = 'P0001';
  end if;
  if (select count(*) from public.chat_attachments a
       where a.conversation_id = p_conversation_id and a.uploader_user_id = v_uid and a.status <> 'rejected') >= 20 then
    raise exception 'photo_limit' using errcode = '22023';
  end if;
  v_path := p_conversation_id::text || '/' || v_id::text || '.' || v_ext;
  insert into public.chat_attachments (id, conversation_id, uploader_user_id, storage_path)
  values (v_id, p_conversation_id, v_uid, v_path);
  return jsonb_build_object('ok', true, 'photo_id', v_id, 'path', v_path);
end;
$$;
revoke all on function public.chat_start_photo(uuid, text) from public, anon;
grant execute on function public.chat_start_photo(uuid, text) to authenticated;

-- Step 3: the photo is uploaded. Send it as a chat message (the usual rules apply: allowance,
-- closed chats, hiding contact details in the caption) and start the scan.
create or replace function public.chat_submit_photo(p_photo_id uuid, p_caption text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.chat_attachments;
  v_scanner boolean;
  v_sent jsonb;
  v_message uuid;
begin
  select * into a from public.chat_attachments where id = p_photo_id for update;
  if a.id is null or auth.uid() is null or a.uploader_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if a.status <> 'pending' then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'chat-media' and o.name = a.storage_path) then
    raise exception 'photo_missing_file' using errcode = '22023';
  end if;

  v_sent := public.conversation_send(
    a.conversation_id, coalesce(nullif(btrim(coalesce(p_caption, '')), ''), 'Photo'), 'in_app', null);
  v_message := nullif(v_sent->>'message_id', '')::uuid;
  if v_message is null then
    raise exception 'photo_not_sent' using errcode = '22023';
  end if;

  v_scanner := public.vendor_scanner_configured();
  update public.chat_attachments
     set message_id = v_message, status = case when v_scanner then 'scanning' else 'not_scanned' end
   where id = a.id;
  if v_scanner then
    -- The scan runner for dispute photos also handles these: it looks the photo up in both tables.
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', a.id));
  end if;
  return jsonb_build_object('ok', true, 'message_id', v_message, 'filtered', coalesce((v_sent->>'filtered')::boolean, false));
end;
$$;
revoke all on function public.chat_submit_photo(uuid, text) from public, anon;
grant execute on function public.chat_submit_photo(uuid, text) to authenticated;

create or replace function public.record_chat_photo_scan(p_photo_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_status not in ('clean', 'rejected', 'not_scanned') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update public.chat_attachments set status = p_status where id = p_photo_id and status = 'scanning';
end;
$$;
revoke all on function public.record_chat_photo_scan(uuid, text) from public, anon, authenticated;
grant execute on function public.record_chat_photo_scan(uuid, text) to service_role;

-- The photos on a message, for the chat. The path is given only for files the caller may open;
-- others come back with their status so the chat can say "being checked" or "removed".
create or replace function public.chat_message_photos(p_message_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id,
           'status', a.status,
           'path', case when public.chat_attachment_visible(a) then a.storage_path else null end
         ) order by a.created_at), '[]'::jsonb)
    from public.chat_attachments a
   where a.message_id = p_message_id and a.status <> 'pending';
$$;
revoke all on function public.chat_message_photos(uuid) from public, anon;
grant execute on function public.chat_message_photos(uuid) to authenticated, service_role;

-- Messages for the chat: the same list as before, with each message's photos.
create or replace function public.conversation_get_messages(
  p_conversation_id uuid,
  p_after_seq bigint default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.conversation_user_is_participant(p_conversation_id) then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(row_to_json(m)::jsonb order by m.seq asc), '[]'::jsonb)
  into v_rows
  from (
    select
      m.id,
      m.seq,
      m.sender_role,
      m.body,
      m.filtered,
      m.channel,
      m.flags,
      m.status,
      m.created_at,
      public.chat_message_photos(m.id) as photos
    from public.messages m
    where m.conversation_id = p_conversation_id
      and m.seq > coalesce(p_after_seq, 0)
    order by m.seq asc
  ) m;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;
revoke all on function public.conversation_get_messages(uuid, bigint) from public;
grant execute on function public.conversation_get_messages(uuid, bigint) to authenticated, service_role;

-- Staff views: the buyer chat on the request page, and the last messages of a reported chat.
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
      'id', m.id, 'role', m.sender_role, 'body', m.body, 'channel', m.channel, 'created_at', m.created_at,
      'photos', public.chat_message_photos(m.id)
    ) order by m.seq)
    from public.messages m
    where m.conversation_id = v_conv and m.sender_role in ('buyer', 'admin', 'agent', 'bot', 'system')
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_request_chat(uuid) from public, anon;
grant execute on function public.admin_request_chat(uuid) to authenticated;
