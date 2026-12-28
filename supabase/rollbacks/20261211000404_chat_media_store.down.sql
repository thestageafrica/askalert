-- Down for 20261211000404_chat_media_store.sql. A photo waiting for staff goes back to "not scanned"; voice notes are
-- removed, because the old chat cannot show them (their transcripts are messages and stay).
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.service_chat_photos_to_purge(integer)', $x$where a.kind = 'image' and a.removed_at is null and a.created_at <$x$,
      $x$where a.removed_at is null and a.created_at <$x$),
    ('public.service_chat_photos_to_purge(integer)', $x$  end if;
  update public.chat_attachments a set removed_at = timezone('utc', now())
   where a.kind = 'voice' and a.removed_at is null and a.created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('message_media_days', 30))
     and not public.chat_photo_claim_open(a.conversation_id);
  return query$x$,
      $x$  end if;
  return query$x$),
    ('public.chat_start_photo_pre353(uuid,text)', $x$    raise exception 'photo_rate_limited' using errcode = 'P0001';
  end if;
  if public.chat_photos_today(v_uid, null) >= public.usage_setting('chat_photos_per_day', 30) then
    raise exception 'photo_day_limit' using errcode = 'P0001';
  end if;
$x$,
      $x$    raise exception 'photo_rate_limited' using errcode = 'P0001';
  end if;
$x$),
    ('public.conversation_notify_relay(uuid,uuid,text,text,boolean)', $x$begin
  if coalesce(current_setting('askalert.media_quiet', true), '') = 'on' then
    return jsonb_build_object('ok', true, 'skipped', 'media');
  end if;
  if v_block is not null then$x$,
      $x$begin
  if v_block is not null then$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$      v_wa_reason := 'window_closed_or_unavailable';
      if v_media is not null and public.chat_media_template(v_wa_identity, v_key, v_media, v_peer_label, v_url, p_conversation_id) then
        v_wa_ok := true;
        v_wa_reason := 'template';
      end if;
$x$,
      $x$      v_wa_reason := 'window_closed_or_unavailable';
$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$o.idempotency_key = v_key);$x$,
      $x$o.idempotency_key = 'relay:' || p_message_id::text);$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$          v_key,
$x$,
      $x$          'relay:' || p_message_id::text,
$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$              case
                when v_media is not null then
                  v_peer_label || ' sent a ' || v_media || '. Open the chat to ' || case v_media when 'photo' then 'view' else 'hear' end
                  || ' it.' || E'\n\nOpen chat: ' || v_url
                when p_sender_role = 'vendor' then
$x$,
      $x$              case
                when p_sender_role = 'vendor' then
$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$if v_recipient_user is not null and not v_window_only and v_media is null then$x$,
      $x$if v_recipient_user is not null and not v_window_only then$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$  v_hour integer;
  -- 'photo' or 'voice note' while chat_media_deliver announces one; empty for a text.
  v_media text := nullif(current_setting('askalert.media_notice', true), '');
  v_key text := 'relay:' || case when nullif(current_setting('askalert.media_notice', true), '') is null then '' else 'media:' end || p_message_id::text;
begin$x$,
      $x$  v_hour integer;
begin$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

update public.chat_attachments set status = 'not_scanned' where status = 'review';
delete from public.chat_attachments where kind = 'voice' or uploader_user_id is null;
CREATE OR REPLACE FUNCTION public.chat_submit_photo(p_photo_id uuid, p_caption text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
     set thumb_status = coalesce((select case when o.metadata ->> 'mimetype' = 'image/jpeg' and (o.metadata ->> 'size')::bigint between 1 and 153600
                                     then case when v_scanner then 'scanning' else 'not_scanned' end else 'refused' end
                               from storage.objects o where o.bucket_id = 'chat-media' and o.name = a.thumb_path), 'none'),
         message_id = v_message, status = case when v_scanner then 'scanning' else 'not_scanned' end
   where id = a.id;
  if v_scanner then
    -- The scan runner for dispute photos also handles these: it looks the photo up in both tables.
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', a.id));
  end if;
  return jsonb_build_object('ok', true, 'message_id', v_message, 'filtered', coalesce((v_sent->>'filtered')::boolean, false));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.chat_message_photos(p_message_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id,
           'status', a.status,
           'path', case when public.chat_attachment_visible(a) then a.storage_path else null end,
           'thumb', case when public.chat_thumb_visible(a) then a.thumb_path else null end
         ) order by a.created_at), '[]'::jsonb)
    from public.chat_attachments a
   where a.message_id = p_message_id and a.status <> 'pending';
$function$
;

CREATE OR REPLACE FUNCTION public.record_chat_photo_scan(p_photo_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if p_status not in ('clean', 'rejected', 'not_scanned') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update public.chat_attachments set status = p_status where id = p_photo_id and status = 'scanning';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.chat_attachment_visible_pre353(a chat_attachments)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when a.status = 'rejected' or a.status = 'pending' then false
    when a.uploader_user_id = auth.uid() then true
    when a.status = 'clean' then public.conversation_user_has_seat(a.conversation_id)
      or public.staff_recently_opened_chat(a.conversation_id)
    when a.status = 'not_scanned' then public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
      and public.staff_recently_opened_chat(a.conversation_id)
    else false
  end;
$function$
;

CREATE OR REPLACE FUNCTION public.chat_thumb_visible(a chat_attachments)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select a.thumb_path is not null and public.chat_attachment_visible(a) and (a.thumb_status = 'clean'
    or (a.thumb_status in ('scanning', 'not_scanned') and a.uploader_user_id = auth.uid())
    or (a.thumb_status = 'not_scanned' and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])));
$function$
;

drop function if exists public.admin_open_media_original(uuid, text);
drop function if exists public.admin_media_decide(uuid, text, text, text);
drop function if exists public.admin_media_queue();
drop function if exists public.record_chat_media_check(uuid, text, text, boolean, boolean, text, integer);
drop function if exists public.chat_media_set_transcript(public.chat_attachments, text);
drop function if exists public.chat_media_refuse(uuid, text);
drop function if exists public.chat_media_deliver(uuid);
drop function if exists public.chat_media_tell_sender(public.chat_attachments, text);
drop function if exists public.chat_media_template(uuid, text, text, text, text, uuid);
drop function if exists public.chat_media_mine(public.chat_attachments);
drop function if exists public.chat_photos_today(uuid, uuid);
drop function if exists public.chat_side_user(uuid, text);
drop table if exists public.staff_media_opens;
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'] where id = 'chat-media';
drop index if exists public.chat_attachments_waiting_idx;
alter table public.chat_attachments drop constraint if exists chat_attachments_status_check;
alter table public.chat_attachments add constraint chat_attachments_status_check check (status in ('pending', 'scanning', 'clean', 'rejected', 'not_scanned'));
alter table public.chat_attachments alter column uploader_user_id set not null,
  drop column if exists kind, drop column if exists source, drop column if exists sender_role, drop column if exists identity_id,
  drop column if exists source_ref, drop column if exists mime_type, drop column if exists duration_seconds, drop column if exists reason,
  drop column if exists has_qr, drop column if exists has_transcript, drop column if exists reviewed_by, drop column if exists reviewed_at;

notify pgrst, 'reload schema';
