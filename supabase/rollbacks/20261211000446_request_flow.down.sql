-- Undoes 20261211000446_request_flow.sql. Photos added in the app would lose their owner, so it stops while any are still kept.
do $$ begin
  if exists (select 1 from public.message_media where uploaded_by is not null and not storage_purged and status <> 'pending') then
    raise exception 'app_request_photos_exist';
  end if;
end $$;
drop trigger if exists profiles_request_flow_deleted on public.profiles;
drop function if exists public.request_flow_account_deleted();
drop policy if exists request_media_insert on storage.objects;
drop function if exists public.can_upload_request_media(text);
drop function if exists public.record_request_voice(uuid, text, text, text);
drop function if exists public.request_voice_words(uuid);
drop function if exists public.request_media_submit(uuid);
drop function if exists public.request_media_start(text, text, uuid);
drop function if exists public.request_media_options();
delete from public.request_media where message_media_id in (select id from public.message_media where uploaded_by is not null);
delete from public.message_media where uploaded_by is not null;
drop index if exists public.message_media_uploaded_by_idx;
alter table public.message_media drop constraint if exists message_media_has_source, drop column if exists uploaded_by,
  alter column message_id set not null, alter column thread_id set not null;
drop table if exists public.request_drafts;
delete from public.price_settings where key in ('request_draft_days', 'request_voice_per_hour');
update public.price_settings set label = 'WhatsApp photos kept on one request', app_reads = false where key = 'whatsapp_photos_per_request';

CREATE OR REPLACE FUNCTION public.admin_media_queue()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(q.item order by q.at) from (
    select a.created_at as at, jsonb_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'reason', a.reason, 'from', a.sender_role, 'place', 'chat',
        'source', a.source, 'seconds', a.duration_seconds, 'at', a.created_at, 'thumb', case when public.chat_thumb_visible(a) then a.thumb_path end) as item
      from public.chat_attachments a where a.status in ('review', 'not_scanned') and a.message_id is not null and a.removed_at is null
    union all
    select mm.created_at, jsonb_build_object('id', mm.id, 'kind', 'image', 'status', mm.check_status, 'reason', mm.check_reason, 'from', 'buyer', 'place', 'request',
        'source', 'whatsapp', 'seconds', null, 'at', mm.created_at, 'thumb', mm.thumbnail_path)
      from public.message_media mm where mm.check_status in ('review', 'not_scanned') and mm.status = 'stored'
    union all
    select i.created_at, jsonb_build_object('id', i.id, 'kind', 'image', 'status', i.status, 'reason', i.reason, 'from', 'vendor', 'place', 'portfolio',
        'source', 'in_app', 'seconds', null, 'at', i.created_at, 'thumb', coalesce(i.thumb_path, i.storage_path))
      from public.vendor_portfolio i where i.status in ('review', 'not_scanned') and i.removed_at is null
    order by 1 limit 100) q), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.run_message_retention()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  media_cleared integer := 0;
  bodies_archived integer := 0;
begin
  update public.messages
  set media = null,
      updated_at = timezone('utc', now())
  where media is not null
    and created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('message_media_days', 30))
    and not public.conversation_under_review(conversation_id);
  get diagnostics media_cleared = row_count;

  update public.messages
  set body_summary = coalesce(body_summary, left(coalesce(body, ''), 160)),
      body = null,
      archived_at = coalesce(archived_at, timezone('utc', now())),
      updated_at = timezone('utc', now())
  where body is not null
    and created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('message_text_days', 90))
    and not public.conversation_under_review(conversation_id);
  get diagnostics bodies_archived = row_count;

  return jsonb_build_object(
    'media_cleared', media_cleared,
    'bodies_archived', bodies_archived
  );
end;
$function$;
