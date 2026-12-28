-- A small picture stored next to each chat photo, for the chat list. The sender's browser makes it; the server checks its
-- type and size and scans it like the photo. It is shown to exactly the people who may open the photo, and goes when the
-- photo goes. A photo without one, old or new, is shown as before.
-- Down: supabase/rollbacks/20261211000398_chat_photo_thumbnails.down.sql

alter table public.chat_attachments add column thumb_path text unique;
alter table public.chat_attachments add column thumb_status text not null default 'none'
  check (thumb_status in ('none', 'scanning', 'clean', 'not_scanned', 'refused'));

create function public.chat_thumb_visible(a public.chat_attachments)
returns boolean language sql stable security definer set search_path = public as $$
  select a.thumb_path is not null and public.chat_attachment_visible(a) and (a.thumb_status = 'clean'
    or (a.thumb_status in ('scanning', 'not_scanned') and a.uploader_user_id = auth.uid())
    or (a.thumb_status = 'not_scanned' and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])));
$$;
revoke all on function public.chat_thumb_visible(public.chat_attachments) from public, anon, authenticated;

create or replace function public.can_upload_chat_file(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_attachments a
                  where p_name in (a.storage_path, a.thumb_path) and a.status = 'pending' and a.uploader_user_id = auth.uid());
$$;
create or replace function public.can_view_chat_file(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_attachments a where a.storage_path = p_name and public.chat_attachment_visible(a))
      or exists (select 1 from public.chat_attachments a where a.thumb_path = p_name and public.chat_thumb_visible(a));
$$;

-- The scan job says what the small picture is. A virus in it refuses the photo too.
create function public.record_chat_thumb_scan(p_photo_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('clean', 'not_scanned', 'refused') then raise exception 'invalid_status' using errcode = '22023'; end if;
  update public.chat_attachments set thumb_status = p_status where id = p_photo_id and thumb_status = 'scanning';
end;
$$;
revoke all on function public.record_chat_thumb_scan(uuid, text) from public, anon, authenticated;
grant execute on function public.record_chat_thumb_scan(uuid, text) to service_role;

do $do$
declare
  c record; v_def text;
begin
  for c in select * from (values
    ('public.chat_start_photo(uuid, text)', $a$  v_side text;$a$, $b$  v_side text; v_slot jsonb; v_thumb text;$b$),
    ('public.chat_start_photo(uuid, text)', $a$  return public.chat_start_photo_pre353(p_conversation_id, p_content_type);$a$,
      $b$  v_slot := public.chat_start_photo_pre353(p_conversation_id, p_content_type);
  v_thumb := p_conversation_id::text || '/' || (v_slot ->> 'photo_id') || '_small.jpg';
  update public.chat_attachments set thumb_path = v_thumb where id = (v_slot ->> 'photo_id')::uuid;
  return v_slot || jsonb_build_object('thumb_path', v_thumb);$b$),
    -- At most 150 KB and a JPEG; the scan job then reads the bytes. Anything else is refused and never shown.
    ('public.chat_submit_photo(uuid, text)', $a$     set message_id = v_message, status$a$,
      $b$     set thumb_status = coalesce((select case when o.metadata ->> 'mimetype' = 'image/jpeg' and (o.metadata ->> 'size')::bigint between 1 and 153600
                                     then case when v_scanner then 'scanning' else 'not_scanned' end else 'refused' end
                               from storage.objects o where o.bucket_id = 'chat-media' and o.name = a.thumb_path), 'none'),
         message_id = v_message, status$b$),
    ('public.chat_message_photos(uuid)', $a$then a.storage_path else null end$a$,
      $b$then a.storage_path else null end,
           'thumb', case when public.chat_thumb_visible(a) then a.thumb_path else null end$b$),
    -- Both files come back under the photo's id, so a photo is marked cleared only after both are gone.
    ('public.service_chat_photos_to_purge(integer)', $a$    select a.id, a.storage_path from public.chat_attachments a
     where a.removed_at is not null and a.purged_at is null
       and not public.chat_photo_claim_open(a.conversation_id)
     order by a.removed_at limit least(greatest(coalesce(p_limit, 40), 1), 200);$a$,
      $b$    select x.id, f.path from (select * from public.chat_attachments a
     where a.removed_at is not null and a.purged_at is null
       and not public.chat_photo_claim_open(a.conversation_id)
     order by a.removed_at limit least(greatest(coalesce(p_limit, 40), 1), 200)) x
      cross join lateral unnest(array[x.storage_path, x.thumb_path]) as f(path) where f.path is not null;$b$)
  ) as x(fn, was, becomes) loop
    v_def := pg_get_functiondef(c.fn::regprocedure);
    if position(c.was in v_def) = 0 or position(c.becomes in v_def) > 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

notify pgrst, 'reload schema';
