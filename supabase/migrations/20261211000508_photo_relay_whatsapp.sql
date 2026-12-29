-- A photo sent on WhatsApp can reach the other person's WhatsApp as a picture. All of it is behind chat_media_into_whatsapp, which stays OFF.
-- Only the copy our scanner drew again may leave, and only as JPEG or PNG up to 5 MB. With the switch off, everything is as before.
-- Down: supabase/rollbacks/20261211000508_photo_relay_whatsapp.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('508', p_sig, p_pairs);
$$;

-- Every WhatsApp word of this feature.
create function public.chat_photo_words(p_key text)
returns text language sql immutable set search_path = public as $$
  select case p_key
    when 'being_checked' then 'A photo with this message is being checked. It comes here once it is checked.'
    when 'in_app' then 'This message has a photo. Open the app to see it.' end;
$$;
revoke all on function public.chat_photo_words(text) from public, anon, authenticated;
insert into public.notification_templates (event_key, title_tmpl, body_tmpl, deep_link, channels) values
  ('chat_photo.refused', 'Photo not accepted', '{{why}}', '/app/chats/', '["in_app"]') on conflict (event_key) do nothing;

-- The size of the copy we drew. Empty: the stored file may still be the one the person sent, so it never goes to WhatsApp.
alter table public.chat_attachments add column copy_bytes integer check (copy_bytes > 0);

create function public.record_chat_photo_copy(p_id uuid, p_bytes integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.chat_attachments set copy_bytes = p_bytes where id = p_id and kind = 'image' and status = 'scanning';
end;
$$;
revoke all on function public.record_chat_photo_copy(uuid, integer) from public, anon, authenticated;
grant execute on function public.record_chat_photo_copy(uuid, integer) to service_role;

-- May a photo of this kind from this sender go to WhatsApp as a picture? The size is known only after the check.
create function public.chat_photo_goes_as_picture(p_source text, p_kind text, p_mime text, p_user uuid, p_side text)
returns boolean language sql security definer set search_path = public as $$
  select case when p_source = 'whatsapp' and p_kind = 'image' and p_mime in ('image/jpeg', 'image/png') and public.feature_on('chat_media_into_whatsapp')
    then coalesce((public.chat_media_quote(p_user, p_side, 'image') ->> 'paid_plan')::boolean, false) else false end;
$$;
revoke all on function public.chat_photo_goes_as_picture(text, text, text, uuid, text) from public, anon, authenticated;

-- 1. The text of the message goes at once, with one added line about the photo.
select pg_temp.patch('public.conversation_notify_relay_pre41(uuid, uuid, text, text, boolean)', array[
  $a$|| p_message_id::text;
begin$a$, $b$|| p_message_id::text;
  -- One line about the photo of this message, set by the function that stores the photo.
  v_line text := coalesce(E'\n\n' || nullif(current_setting('askalert.media_line', true), ''), '');
begin$b$,
  $a$|| coalesce(p_body, '')
                  || E'\n\nReply here$a$, $b$|| coalesce(p_body, '') || v_line
                  || E'\n\nReply here$b$,
  $a$|| coalesce(p_body, '')
                  || E'\n\nOpen chat$a$, $b$|| coalesce(p_body, '') || v_line
                  || E'\n\nOpen chat$b$,
  $a$  if v_wa_identity is not null then
    select wi.last_inbound_at is not null$a$, $b$  -- They already read on WhatsApp that this message has a photo.
  if coalesce(current_setting('askalert.media_app_only', true), '') = 'on' then v_wa_identity := null; end if;

  if v_wa_identity is not null then
    select wi.last_inbound_at is not null$b$]);

select pg_temp.patch('public.whatsapp_media_store(uuid, uuid, text, text, uuid, text, text, text, integer)', array[
  $a$    v_sent := public.conversation_send($a$, $b$    perform set_config('askalert.media_line', case when v_caption is null or not public.feature_on('chat_media_into_whatsapp') then ''
      when public.chat_photo_goes_as_picture('whatsapp', p_kind, p_mime, v_user, v_role) then public.chat_photo_words('being_checked')
      else public.chat_photo_words('in_app') end, true);
    v_sent := public.conversation_send($b$,
  $a$  perform set_config('askalert.media_quiet', '', true);
  if v_scanner$a$, $b$  perform set_config('askalert.media_quiet', '', true);
  perform set_config('askalert.media_line', '', true);
  if v_scanner$b$]);

-- 2. A photo from the app: the text, and "open the app". No picture.
select pg_temp.patch('public.chat_submit_photo(uuid, text)', array[
  $a$  v_sent := public.conversation_send($a$, $b$  perform set_config('askalert.media_line', case when v_caption is not null and public.feature_on('chat_media_into_whatsapp')
    then public.chat_photo_words('in_app') else '' end, true);
  v_sent := public.conversation_send($b$,
  $a$  perform set_config('askalert.media_quiet', '', true);
$a$, $b$  perform set_config('askalert.media_quiet', '', true);
  perform set_config('askalert.media_line', '', true);
$b$]);

-- 3. It passed. The notice that says "sent a photo" becomes the picture itself, in the same transaction, so quiet hours, the 24-hour window and a
-- swipe to reply work as they do for that notice. With the window closed there is no such notice to turn into a picture.
select pg_temp.patch('public.chat_media_deliver(uuid)', array[
  $a$v_identity uuid; v_res jsonb; v_what text;$a$, $b$v_res jsonb; v_what text; v_picture boolean := false;$b$,
  $a$    perform set_config('askalert.media_notice', coalesce(v_what, ''), true);$a$, $b$    if a.kind = 'image' and public.feature_on('chat_media_into_whatsapp') then
      v_picture := coalesce(a.copy_bytes, 0) between 1 and 5242880
        and public.chat_photo_goes_as_picture(a.source, a.kind, a.mime_type, public.chat_side_user(a.conversation_id, v_role), v_role);
      perform set_config('askalert.media_app_only', case when not v_picture and exists (select 1 from public.whatsapp_outbox o
        where o.idempotency_key = 'relay:' || m.id::text and position(public.chat_photo_words('in_app') in o.payload ->> 'body') > 0) then 'on' else '' end, true);
    end if;
    perform set_config('askalert.media_notice', coalesce(v_what, ''), true);$b$,
  $a$    perform set_config('askalert.media_notice', '', true);$a$, $b$    perform set_config('askalert.media_notice', '', true);
    perform set_config('askalert.media_app_only', '', true);$b$,
  $a$    -- The picture itself on WhatsApp: a switch, off, and for senders on a paid plan. WhatsApp shows no WebP.
    if a.kind = 'image' and a.mime_type in ('image/jpeg', 'image/png') and public.feature_on('chat_media_into_whatsapp')
       and coalesce((v_res -> 'whatsapp' ->> 'ok')::boolean, false) and v_res -> 'whatsapp' ->> 'reason' = 'queued'
       and coalesce((public.chat_media_quote(public.chat_side_user(a.conversation_id, v_role), v_role, 'image') ->> 'paid_plan')::boolean, false) then
      select o.identity_id into v_identity from public.whatsapp_outbox o where o.idempotency_key = 'relay:media:' || m.id::text;
      insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
      values (v_identity, 'relay:file:' || a.id::text, jsonb_build_object('channel', 'whatsapp', 'kind', 'image', 'storageBucket', 'chat-media',
        'storagePath', a.storage_path, 'mimeType', a.mime_type, 'safeFilename', 'photo', 'serviceWindowOnly', true), 'queued')
      on conflict (idempotency_key) do nothing;
    end if;$a$, $b$    -- Only our own copy, for senders on a paid plan. WhatsApp shows no WebP and takes 5 MB. A swipe on the picture replies to the chat.
    if v_picture and v_res -> 'whatsapp' ->> 'reason' in ('queued', 'held_quiet_hours') then
      update public.whatsapp_outbox o
         set payload = (o.payload - 'body' - 'buttons') || jsonb_build_object('kind', 'image', 'storageBucket', 'chat-media', 'storagePath', a.storage_path,
               'mimeType', a.mime_type, 'safeFilename', 'photo', 'serviceWindowOnly', true,
               'caption', left(split_part(o.payload ->> 'body', ' Open the chat', 1) || case when m.body <> 'Photo' then E'\n' || m.body else '' end, 900))
       where o.idempotency_key = 'relay:media:' || m.id::text and o.status = 'queued';
    end if;$b$]);

-- A picture has a caption, not a body with a Reply button.
select pg_temp.patch('public.whatsapp_outbox_shape()', array[
  $a$'relay:%' and new.payload->>'conversationId' is not null then$a$, $b$'relay:%' and new.payload->>'conversationId' is not null and new.payload->>'kind' is distinct from 'image' then$b$]);

-- 4. The window is closed: the template, only while Meta has it live and approved. Otherwise the notice in the app is all.
select pg_temp.patch('public.chat_media_template(uuid, text, text, text, text, uuid)', array[
  $a$t.language_code = 'en' and t.status = 'approved')$a$, $b$t.language_code = 'en' and t.status = 'approved')
     or lower(coalesce((public.wa_live_template('askalert_chat_media', 'en')).status, '')) <> 'approved'$b$]);

-- 5. A photo that is not accepted: nothing on WhatsApp, and the sender reads it in the app. A WhatsApp sender with no account has no app, so
-- they are still answered in their own chat with us.
select pg_temp.patch('public.chat_media_tell_sender(public.chat_attachments, text)', array[
  $a$v_body text;
begin
  if a.source <> 'whatsapp' or a.identity_id is null then return; end if;$a$, $b$v_body text; v_user uuid;
begin
  if p_state = 'refused' and a.kind = 'image' and public.feature_on('chat_media_into_whatsapp') then
    v_user := coalesce(a.uploader_user_id, public.chat_side_user(a.conversation_id, a.sender_role));
  end if;
  if v_user is null and (a.source <> 'whatsapp' or a.identity_id is null) then return; end if;$b$,
  $a$  insert into public.whatsapp_outbox$a$, $b$  if v_user is not null then
    perform public.notify(v_user::text, a.sender_role, 'chat_photo.refused', jsonb_build_object('why', v_body),
      case a.sender_role when 'vendor' then '/vendor' else '/app' end || '/chat/open/?id=' || a.conversation_id, 'chat_photo.refused:' || a.id);
    return;
  end if;
  insert into public.whatsapp_outbox$b$]);

notify pgrst, 'reload schema';
