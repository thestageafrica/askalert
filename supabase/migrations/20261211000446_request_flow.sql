-- Asking for a job in the app: a draft kept on the server (never in the browser), photos with the request, and a voice note that
-- becomes the buyer's own words on a paid plan. Photos and voice use the store and the checks a WhatsApp request already has.
-- Down: supabase/rollbacks/20261211000446_request_flow.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads, buckets) values
  ('request_draft_days', 14, 1, 60, 'media', 'days', 'An unfinished request is kept for', false, null),
  ('request_voice_per_hour', 10, 1, 60, 'media', 'count', 'Voice notes one buyer can turn into words in an hour', false, null)
on conflict (key) do nothing;
update public.price_settings set label = 'Photos kept on one request', app_reads = true where key = 'whatsapp_photos_per_request';

-- One unfinished request for each person. It holds their budget and address, so only they can read it: there is no staff or vendor policy.
create table public.request_drafts (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  body jsonb not null check (jsonb_typeof(body) = 'object' and length(body::text) <= 16000),
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.request_drafts enable row level security;
revoke all on public.request_drafts from anon, authenticated;
grant select, insert, update, delete on public.request_drafts to authenticated, service_role;
create policy request_drafts_own on public.request_drafts to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy request_drafts_service on public.request_drafts to service_role using (true) with check (true);
create trigger request_drafts_updated_at before update on public.request_drafts for each row execute function public.set_updated_at();

-- A file from the app has no WhatsApp message; it has the person who added it.
alter table public.message_media alter column message_id drop not null, alter column thread_id drop not null, add column uploaded_by uuid;
alter table public.message_media add constraint message_media_has_source check (uploaded_by is not null or (message_id is not null and thread_id is not null));
create index message_media_uploaded_by_idx on public.message_media (uploaded_by, created_at) where uploaded_by is not null;

-- What the request screen may offer: how many photos, and whether this buyer's plan has voice notes.
create function public.request_media_options()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return jsonb_build_object('photos', public.usage_setting('whatsapp_photos_per_request', 3), 'voice_seconds', public.usage_setting('voice_note_seconds', 60),
    'voice', (public.chat_media_quote(auth.uid(), 'buyer', 'voice') ->> 'voice_allowed')::boolean);
end;
$$;
revoke all on function public.request_media_options() from public, anon;
grant execute on function public.request_media_options() to authenticated;

create function public.request_media_start(p_kind text, p_content_type text, p_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_id uuid := gen_random_uuid(); v_path text; v_max integer := public.usage_setting('whatsapp_photos_per_request', 3);
  v_ext text := case p_content_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
    when 'audio/webm' then 'webm' when 'audio/ogg' then 'ogg' when 'audio/mp4' then 'm4a' end;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('image', 'voice') or v_ext is null or p_content_type not like (case p_kind when 'image' then 'image/%' else 'audio/%' end) then
    raise exception 'file_type' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('request_media:' || v_uid::text));
  if p_kind = 'image' then
    if p_request_id is null or not public.buyer_owns_request(p_request_id, v_uid) then raise exception 'not_authorised' using errcode = '42501'; end if;
    if not exists (select 1 from public.requests where id = p_request_id and status not in ('cancelled', 'expired', 'closed')) then
      raise exception 'request_closed' using errcode = '22023';
    end if;
    -- An upload that never finished stops counting after ten minutes. A refused photo leaves room for another.
    if (select count(*) from public.message_media where request_id = p_request_id and media_kind = 'image' and check_status is distinct from 'rejected'
          and (status = 'stored' or (status = 'pending' and created_at > timezone('utc', now()) - interval '10 minutes'))) >= v_max then
      raise exception 'photo_limit' using errcode = '22023';
    end if;
  else
    if not (public.chat_media_quote(v_uid, 'buyer', 'voice') ->> 'voice_allowed')::boolean then raise exception 'voice_not_in_plan' using errcode = '22023'; end if;
    if (select count(*) from public.message_media where uploaded_by = v_uid and media_kind = 'audio' and created_at > timezone('utc', now()) - interval '1 hour')
        >= public.usage_setting('request_voice_per_hour', 10) then
      raise exception 'too_many_requests' using errcode = 'P0001';
    end if;
  end if;
  v_path := 'request/' || v_id::text || '.' || v_ext;
  insert into public.message_media (id, uploaded_by, request_id, direction, media_kind, mime_type, storage_path, status, safe_label)
  values (v_id, v_uid, case when p_kind = 'image' then p_request_id end, 'in', case p_kind when 'image' then 'image' else 'audio' end, p_content_type, v_path, 'pending',
    case p_kind when 'image' then 'Photo' else 'Voice note' end);
  return jsonb_build_object('id', v_id, 'path', v_path);
end;
$$;
revoke all on function public.request_media_start(text, text, uuid) from public, anon;
grant execute on function public.request_media_start(text, text, uuid) to authenticated;

create function public.request_media_submit(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.message_media; v_size bigint; v_mb integer;
begin
  select * into m from public.message_media where id = p_id for update;
  if auth.uid() is null or m.id is null or m.uploaded_by is distinct from auth.uid() then raise exception 'not_authorised' using errcode = '42501'; end if;
  if m.status <> 'pending' then return jsonb_build_object('ok', m.status = 'stored', 'status', m.check_status); end if;
  select coalesce((o.metadata ->> 'size')::bigint, 0) into v_size from storage.objects o where o.bucket_id = 'message-media' and o.name = m.storage_path;
  if v_size is null then raise exception 'photo_missing_file' using errcode = '22023'; end if;
  v_mb := case m.media_kind when 'image' then public.usage_setting('chat_photo_mb', 5) else public.usage_setting('whatsapp_audio_mb', 16) end;
  if v_size > v_mb::bigint * 1048576 then
    -- "deleted" and not purged yet: the clean-up job removes the file.
    update public.message_media set status = 'deleted', failure_code = 'too_large', deleted_at = timezone('utc', now()) where id = m.id;
    return jsonb_build_object('ok', false, 'status', 'rejected', 'reason', 'too_large');
  end if;
  if m.media_kind = 'image' then
    update public.message_media set status = 'stored', byte_size = v_size where id = m.id;
    insert into public.request_media (request_id, message_media_id) values (m.request_id, m.id) on conflict do nothing;
  else
    update public.message_media set status = 'stored', byte_size = v_size, check_status = 'scanning', retain_until = timezone('utc', now()) + interval '1 day' where id = m.id;
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', m.id));
  end if;
  return jsonb_build_object('ok', true, 'status', (select check_status from public.message_media where id = m.id));
end;
$$;
revoke all on function public.request_media_submit(uuid) from public, anon;
grant execute on function public.request_media_submit(uuid) to authenticated;

-- The words of the buyer's own voice note, for them to read and correct. Only the words they then send go on the request.
create function public.request_voice_words(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m public.message_media;
begin
  select * into m from public.message_media where id = p_id and media_kind = 'audio';
  if auth.uid() is null or m.id is null or m.uploaded_by is distinct from auth.uid() then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('status', coalesce(m.check_status, 'rejected'), 'reason', m.check_reason, 'words', m.transcript);
end;
$$;
revoke all on function public.request_voice_words(uuid) from public, anon;
grant execute on function public.request_voice_words(uuid) to authenticated;

create function public.record_request_voice(p_id uuid, p_status text, p_transcript text, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
declare v_words text := nullif(left(btrim(coalesce(p_transcript, '')), 1000), ''); v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  v_status := case when p_status = 'clean' and v_words is not null then 'clean' else 'rejected' end;
  -- The recording goes at the next clean-up; ten minutes is enough for the app to read the words.
  update public.message_media set check_status = v_status, transcript = case when v_status = 'clean' then v_words end, retain_until = timezone('utc', now()) + interval '10 minutes',
      check_reason = case when v_status = 'clean' then null when p_reason = 'too_long' then 'too_long' when p_status = 'rejected' then 'unsafe_file' else 'not_heard' end
   where id = p_id and uploaded_by is not null and media_kind = 'audio' and check_status = 'scanning';
  return case when found then v_status else 'skipped' end;
end;
$$;
revoke all on function public.record_request_voice(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.record_request_voice(uuid, text, text, text) to service_role;

create function public.can_upload_request_media(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.message_media
    where storage_path = p_name and uploaded_by = auth.uid() and status = 'pending' and created_at > timezone('utc', now()) - interval '10 minutes');
$$;
revoke all on function public.can_upload_request_media(text) from public, anon;
grant execute on function public.can_upload_request_media(text) to authenticated, service_role;
create policy request_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'message-media' and public.can_upload_request_media(name));

-- Asking to delete the account removes the draft at once and lets the clean-up job take the files.
create function public.request_flow_account_deleted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.request_drafts where user_id = new.id;
  update public.message_media set retain_until = timezone('utc', now()) where uploaded_by = new.id and status = 'stored';
  return new;
end;
$$;
revoke all on function public.request_flow_account_deleted() from public, anon, authenticated;
create trigger profiles_request_flow_deleted after update of deletion_requested_at, deleted_at on public.profiles
  for each row when (new.deletion_requested_at is not null or new.deleted_at is not null) execute function public.request_flow_account_deleted();

create or replace function pg_temp.patch(p_fn text, p_was text, p_becomes text) returns void language plpgsql as $$
declare v_def text := replace(pg_get_functiondef(p_fn::regprocedure), chr(13), '');
begin
  if position(p_was in v_def) = 0 then raise exception '% did not match', p_fn; end if;
  execute replace(v_def, p_was, p_becomes);
end;
$$;
-- Staff see where a photo came from; old drafts and uploads that never finished go with the daily clean-up.
select pg_temp.patch('public.admin_media_queue()', $x$'place', 'request',
        'source', 'whatsapp',$x$, $x$'place', 'request',
        'source', case when mm.uploaded_by is null then 'whatsapp' else 'in_app' end,$x$);
select pg_temp.patch('public.run_message_retention()', $x$  return jsonb_build_object($x$, $x$  delete from public.request_drafts where updated_at < timezone('utc', now()) - make_interval(days => public.usage_setting('request_draft_days', 14));
  update public.message_media set status = 'deleted', deleted_at = timezone('utc', now())
   where uploaded_by is not null and status = 'pending' and created_at < timezone('utc', now()) - interval '1 day';

  return jsonb_build_object($x$);

notify pgrst, 'reload schema';
