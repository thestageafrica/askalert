-- Undo 20261211000398_chat_photo_thumbnails.sql. Small pictures already in storage are no longer shown to anyone; empty them
-- from the chat-media bucket by their "_small.jpg" ending if this is not applied again.
do $do$
declare
  c record; v_def text;
begin
  for c in select * from (values
    ('public.service_chat_photos_to_purge(integer)', $a$    select a.id, a.storage_path from public.chat_attachments a
     where a.removed_at is not null and a.purged_at is null
       and not public.chat_photo_claim_open(a.conversation_id)
     order by a.removed_at limit least(greatest(coalesce(p_limit, 40), 1), 200);$a$,
      $b$    select x.id, f.path from (select * from public.chat_attachments a
     where a.removed_at is not null and a.purged_at is null
       and not public.chat_photo_claim_open(a.conversation_id)
     order by a.removed_at limit least(greatest(coalesce(p_limit, 40), 1), 200)) x
      cross join lateral unnest(array[x.storage_path, x.thumb_path]) as f(path) where f.path is not null;$b$),
    ('public.chat_message_photos(uuid)', $a$then a.storage_path else null end$a$,
      $b$then a.storage_path else null end,
           'thumb', case when public.chat_thumb_visible(a) then a.thumb_path else null end$b$),
    ('public.chat_submit_photo(uuid, text)', $a$     set message_id = v_message, status$a$,
      $b$     set thumb_status = coalesce((select case when o.metadata ->> 'mimetype' = 'image/jpeg' and (o.metadata ->> 'size')::bigint between 1 and 153600
                                     then case when v_scanner then 'scanning' else 'not_scanned' end else 'refused' end
                               from storage.objects o where o.bucket_id = 'chat-media' and o.name = a.thumb_path), 'none'),
         message_id = v_message, status$b$),
    ('public.chat_start_photo(uuid, text)', $a$  return public.chat_start_photo_pre353(p_conversation_id, p_content_type);$a$,
      $b$  v_slot := public.chat_start_photo_pre353(p_conversation_id, p_content_type);
  v_thumb := p_conversation_id::text || '/' || (v_slot ->> 'photo_id') || '_small.jpg';
  update public.chat_attachments set thumb_path = v_thumb where id = (v_slot ->> 'photo_id')::uuid;
  return v_slot || jsonb_build_object('thumb_path', v_thumb);$b$),
    ('public.chat_start_photo(uuid, text)', $a$  v_side text;$a$, $b$  v_side text; v_slot jsonb; v_thumb text;$b$)
  ) as x(fn, was, becomes) loop
    v_def := pg_get_functiondef(c.fn::regprocedure);
    if position(c.becomes in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.becomes, c.was);
  end loop;
end $do$;
create or replace function public.can_upload_chat_file(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_attachments a
                  where a.storage_path = p_name and a.status = 'pending' and a.uploader_user_id = auth.uid());
$$;
create or replace function public.can_view_chat_file(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_attachments a
                  where a.storage_path = p_name and public.chat_attachment_visible(a));
$$;
drop function if exists public.record_chat_thumb_scan(uuid, text);
drop function if exists public.chat_thumb_visible(public.chat_attachments);
alter table public.chat_attachments drop column if exists thumb_status;
alter table public.chat_attachments drop column if exists thumb_path;
notify pgrst, 'reload schema';
