-- Down for 20261211000406_request_photos_checked.sql
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.admin_open_media_original(uuid, text)', $x$  if a.id is null then return public.request_photo_open(p_id, v_reason); end if;
$x$,
      $x$  if a.id is null then raise exception 'not_found' using errcode = '22023'; end if;
$x$),
    ('public.admin_media_decide(uuid, text, text, text)', $x$  if a.id is null then return public.request_photo_decide(p_id, p_decision, p_reason); end if;
$x$,
      $x$  if a.id is null then raise exception 'already_decided' using errcode = '22023'; end if;
$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

create or replace function public.admin_media_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'reason', a.reason, 'from', a.sender_role,
      'source', a.source, 'seconds', a.duration_seconds, 'at', a.created_at, 'thumb', case when public.chat_thumb_visible(a) then a.thumb_path end) order by a.created_at)
    from (select x.* from public.chat_attachments x where x.status in ('review', 'not_scanned') and x.message_id is not null and x.removed_at is null order by x.created_at limit 100) a), '[]'::jsonb);
end;
$$;;

drop policy if exists request_photo_read on storage.objects;
drop trigger if exists request_media_check on public.request_media;
drop function if exists public.request_photo_open(uuid, text);
drop function if exists public.request_photo_decide(uuid, text, text);
drop function if exists public.can_view_request_photo(text);
drop function if exists public.request_photos(uuid);
drop function if exists public.request_photo_viewer(uuid);
drop function if exists public.record_request_photo_check(uuid, text, boolean, boolean);
drop function if exists public.request_photo_tell_buyer(uuid);
drop function if exists public.request_photo_queue_check();
drop index if exists public.message_media_waiting_idx;
alter table public.message_media drop column if exists check_status, drop column if exists check_reason;

notify pgrst, 'reload schema';
