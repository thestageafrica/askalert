-- Prompt 58: WhatsApp media storage, signed access, retention, outbound send.

-- ---------------------------------------------------------------------------
-- message_media
-- ---------------------------------------------------------------------------
create table if not exists public.message_media (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages (id) on delete cascade,
  thread_id uuid not null references public.threads (id) on delete cascade,
  request_id uuid references public.requests (id) on delete set null,
  direction text not null check (direction in ('in', 'out')),
  media_kind text not null check (media_kind in ('image', 'audio', 'document', 'video')),
  mime_type text not null,
  byte_size integer not null default 0 check (byte_size >= 0),
  checksum_sha256 text not null default '',
  storage_bucket text not null default 'message-media',
  storage_path text,
  thumbnail_path text,
  thumbnail_degraded boolean not null default false,
  graph_media_id text,
  status text not null default 'pending'
    check (status in ('pending', 'stored', 'failed', 'expired', 'rejected', 'deleted')),
  failure_code text,
  transcript text,
  transcript_confidence numeric(4, 3),
  low_confidence boolean not null default false,
  safe_label text not null default 'File',
  claim_hold boolean not null default false,
  retain_until timestamptz not null default (timezone('utc', now()) + interval '30 days'),
  storage_purged boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  deleted_at timestamptz,
  constraint message_media_path_when_stored check (
    status <> 'stored' or storage_path is not null
  )
);

create unique index if not exists message_media_message_id_uidx
  on public.message_media (message_id);

create index if not exists message_media_thread_id_idx
  on public.message_media (thread_id, created_at);

create index if not exists message_media_retain_idx
  on public.message_media (retain_until)
  where status = 'stored' and claim_hold = false;

create index if not exists message_media_request_id_idx
  on public.message_media (request_id)
  where request_id is not null;

drop trigger if exists message_media_set_updated_at on public.message_media;
create trigger message_media_set_updated_at
before update on public.message_media
for each row execute function public.set_updated_at();

alter table public.message_media enable row level security;

drop policy if exists message_media_service_all on public.message_media;
create policy message_media_service_all on public.message_media
  for all to service_role
  using (true)
  with check (true);

drop policy if exists message_media_admin_read on public.message_media;
create policy message_media_admin_read on public.message_media
  for select to authenticated
  using (public.is_admin());

grant select on table public.message_media to authenticated;
grant select, insert, update, delete on table public.message_media to service_role;

-- ---------------------------------------------------------------------------
-- Photos attached to a request draft (cap enforced in link function)
-- ---------------------------------------------------------------------------
create table if not exists public.request_media (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  message_media_id uuid not null references public.message_media (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  constraint request_media_unique unique (request_id, message_media_id)
);

create index if not exists request_media_request_id_idx
  on public.request_media (request_id);

alter table public.request_media enable row level security;

drop policy if exists request_media_service_all on public.request_media;
create policy request_media_service_all on public.request_media
  for all to service_role
  using (true)
  with check (true);

drop policy if exists request_media_admin_read on public.request_media;
create policy request_media_admin_read on public.request_media
  for select to authenticated
  using (public.is_admin());

grant select on table public.request_media to authenticated;
grant select, insert, update, delete on table public.request_media to service_role;

-- ---------------------------------------------------------------------------
-- Per-sender media rate (hour bucket). Identity id only — never a phone number.
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_media_rate (
  identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  bucket_hour timestamptz not null,
  media_count integer not null default 0 check (media_count >= 0),
  primary key (identity_id, bucket_hour)
);

alter table public.whatsapp_media_rate enable row level security;

drop policy if exists whatsapp_media_rate_service_all on public.whatsapp_media_rate;
create policy whatsapp_media_rate_service_all on public.whatsapp_media_rate
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.whatsapp_media_rate to service_role;

-- Daily speech-to-text cap keyed by identity id, not a phone number.
create table if not exists public.whatsapp_stt_daily (
  subject_key text not null,
  day date not null,
  units integer not null default 0 check (units >= 0),
  primary key (subject_key, day)
);

alter table public.whatsapp_stt_daily enable row level security;

drop policy if exists whatsapp_stt_daily_service_all on public.whatsapp_stt_daily;
create policy whatsapp_stt_daily_service_all on public.whatsapp_stt_daily
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.whatsapp_stt_daily to service_role;

-- ---------------------------------------------------------------------------
-- Private storage bucket. Service role writes inbound files.
-- Admins may read, and may upload only under out/<thread>/<id>/original.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('message-media', 'message-media', false)
on conflict (id) do update set public = false;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'storage'
      and table_name = 'buckets'
      and column_name = 'file_size_limit'
  ) then
    update storage.buckets
    set file_size_limit = 16777216
    where id = 'message-media';
  end if;
end
$$;

drop policy if exists message_media_admin_storage_read on storage.objects;
create policy message_media_admin_storage_read on storage.objects
  for select to authenticated
  using (bucket_id = 'message-media' and public.is_admin());

drop policy if exists message_media_admin_storage_insert on storage.objects;
create policy message_media_admin_storage_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'message-media'
    and public.is_admin()
    and (storage.foldername(name))[1] = 'out'
  );

-- ---------------------------------------------------------------------------
-- Rate bump
-- ---------------------------------------------------------------------------
create or replace function public.bump_whatsapp_media_rate(
  p_identity_id uuid,
  p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bucket timestamptz;
  v_count integer;
begin
  v_bucket := date_trunc('hour', timezone('utc', now()));
  insert into public.whatsapp_media_rate (identity_id, bucket_hour, media_count)
  values (p_identity_id, v_bucket, 1)
  on conflict (identity_id, bucket_hour)
  do update set media_count = public.whatsapp_media_rate.media_count + 1
  returning media_count into v_count;

  return jsonb_build_object('allowed', v_count <= greatest(p_limit, 0), 'count', v_count);
end;
$$;

revoke all on function public.bump_whatsapp_media_rate(uuid, integer) from public;
grant execute on function public.bump_whatsapp_media_rate(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Link stored photos on a thread to a request, up to p_max.
-- ---------------------------------------------------------------------------
create or replace function public.link_thread_photos_to_request(
  p_thread_id uuid,
  p_request_id uuid,
  p_max integer default 4
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing integer;
  v_room integer;
  v_linked integer := 0;
begin
  select count(*)::int into v_existing
  from public.request_media
  where request_id = p_request_id;

  v_room := greatest(coalesce(p_max, 4) - v_existing, 0);
  if v_room = 0 then
    return 0;
  end if;

  with picked as (
    select mm.id
    from public.message_media mm
    where mm.thread_id = p_thread_id
      and mm.media_kind = 'image'
      and mm.status = 'stored'
      and not exists (
        select 1 from public.request_media rm where rm.message_media_id = mm.id
      )
    order by mm.created_at
    limit v_room
  ),
  inserted as (
    insert into public.request_media (request_id, message_media_id)
    select p_request_id, picked.id from picked
    on conflict do nothing
    returning message_media_id
  )
  update public.message_media mm
  set request_id = p_request_id
  from inserted
  where mm.id = inserted.message_media_id;

  get diagnostics v_linked = row_count;
  return v_linked;
end;
$$;

revoke all on function public.link_thread_photos_to_request(uuid, uuid, integer) from public;
grant execute on function public.link_thread_photos_to_request(uuid, uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Retention: mark expired rows deleted, clear transcripts, write audit.
-- Returns storage paths so the worker can delete objects. Retries rows that
-- are already deleted but not yet purged from storage.
-- ---------------------------------------------------------------------------
create or replace function public.claim_expired_message_media(
  p_limit integer default 40
)
returns table (
  id uuid,
  storage_bucket text,
  storage_path text,
  thumbnail_path text,
  newly_deleted boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.message_media%rowtype;
begin
  for v_row in
    select *
    from public.message_media mm
    where (
      mm.status = 'stored'
      and mm.claim_hold = false
      and mm.retain_until <= timezone('utc', now())
      and mm.deleted_at is null
    ) or (
      mm.status = 'deleted'
      and mm.storage_purged = false
      and mm.storage_path is not null
    )
    order by mm.retain_until
    limit greatest(p_limit, 1)
    for update skip locked
  loop
    id := v_row.id;
    storage_bucket := v_row.storage_bucket;
    storage_path := v_row.storage_path;
    thumbnail_path := v_row.thumbnail_path;
    newly_deleted := v_row.status = 'stored';

    if v_row.status = 'stored' then
      update public.message_media
      set status = 'deleted',
          transcript = null,
          deleted_at = timezone('utc', now())
      where message_media.id = v_row.id;

      insert into public.audit_log (actor, action, table_name, record_id, payload)
      values (
        'system',
        'media_retention_delete',
        'message_media',
        v_row.id,
        jsonb_build_object(
          'media_kind', v_row.media_kind,
          'byte_size', v_row.byte_size,
          'had_transcript', v_row.transcript is not null
        )
      );
    end if;

    return next;
  end loop;
end;
$$;

revoke all on function public.claim_expired_message_media(integer) from public;
grant execute on function public.claim_expired_message_media(integer) to service_role;

create or replace function public.mark_message_media_purged(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.message_media
  set storage_purged = true
  where id = any (p_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mark_message_media_purged(uuid[]) from public;
grant execute on function public.mark_message_media_purged(uuid[]) to service_role;

-- Hold a file for an open claim so retention skips it.
create or replace function public.hold_message_media_for_claim(p_id uuid, p_hold boolean default true)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.message_media
  set claim_hold = p_hold
  where id = p_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    'system',
    case when p_hold then 'media_claim_hold' else 'media_claim_release' end,
    'message_media',
    p_id,
    jsonb_build_object('claim_hold', p_hold)
  );
end;
$$;

revoke all on function public.hold_message_media_for_claim(uuid, boolean) from public;
grant execute on function public.hold_message_media_for_claim(uuid, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- Desk: media metadata for a thread. Paths are opaque. No original file names.
-- ---------------------------------------------------------------------------
create or replace function public.desk_thread_media(p_thread_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', mm.id,
    'messageId', mm.message_id,
    'kind', mm.media_kind,
    'mimeType', mm.mime_type,
    'byteSize', mm.byte_size,
    'status', mm.status,
    'failureCode', mm.failure_code,
    'transcript', case when mm.status = 'deleted' then null else mm.transcript end,
    'lowConfidence', mm.low_confidence,
    'safeLabel', mm.safe_label,
    'storagePath', case when mm.status = 'stored' then mm.storage_path else null end,
    'thumbnailPath', case when mm.status = 'stored' then mm.thumbnail_path else null end
  ) order by mm.created_at), '[]'::jsonb)
  into v_rows
  from public.message_media mm
  where mm.thread_id = p_thread_id;

  return jsonb_build_object('ok', true, 'media', v_rows);
end;
$$;

revoke all on function public.desk_thread_media(uuid) from public;
grant execute on function public.desk_thread_media(uuid) to authenticated;
grant execute on function public.desk_thread_media(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Admin send image or document inside the 24-hour window.
-- The file must already sit at out/<thread>/<uuid>/original.
-- ---------------------------------------------------------------------------
create or replace function public.admin_whatsapp_send_media(
  p_thread_id uuid,
  p_kind text,
  p_mime text,
  p_byte_size integer,
  p_checksum text,
  p_storage_path text,
  p_caption text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_identity uuid;
  v_human boolean;
  v_inbound timestamptz;
  v_message_id uuid;
  v_outbox_id uuid;
  v_media_id uuid;
  v_caption text;
  v_mime text;
  v_filename text;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select ur.role into v_role
  from public.user_roles ur
  where ur.user_id = auth.uid()
    and ur.status = 'active'
    and ur.role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly')
  order by case ur.role
    when 'admin_super' then 1
    when 'admin_operations' then 2
    when 'admin_support' then 3
    else 4
  end
  limit 1;

  if v_role = 'admin_readonly' then
    raise exception 'read_only';
  end if;

  if p_kind not in ('image', 'document') then
    raise exception 'unsupported_kind';
  end if;

  v_mime := lower(split_part(coalesce(p_mime, ''), ';', 1));
  if p_kind = 'image' and v_mime not in ('image/jpeg', 'image/png', 'image/webp') then
    raise exception 'disallowed_type';
  end if;
  if p_kind = 'document' and v_mime not in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) then
    raise exception 'disallowed_type';
  end if;

  if p_byte_size is null or p_byte_size <= 0 then
    raise exception 'empty_file';
  end if;
  if p_kind = 'image' and p_byte_size > 5242880 then
    raise exception 'oversize';
  end if;
  if p_byte_size > 16777216 then
    raise exception 'oversize';
  end if;

  if p_storage_path !~ (
    '^out/' || p_thread_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/original$'
  ) then
    raise exception 'bad_path';
  end if;

  select th.whatsapp_identity_id, th.human_controlled, coalesce(th.last_inbound_at, wi.last_inbound_at)
  into v_identity, v_human, v_inbound
  from public.threads th
  left join public.whatsapp_identities wi on wi.id = th.whatsapp_identity_id
  where th.id = p_thread_id;

  if v_identity is null then
    raise exception 'thread_not_found';
  end if;
  if not v_human then
    raise exception 'not_human_controlled';
  end if;
  if v_inbound is null or v_inbound < timezone('utc', now()) - interval '23 hours 55 minutes' then
    raise exception 'window_closed';
  end if;

  v_caption := left(trim(coalesce(p_caption, '')), 1024);
  v_filename := case v_mime
    when 'image/png' then 'photo.png'
    when 'image/webp' then 'photo.webp'
    when 'image/jpeg' then 'photo.jpg'
    when 'application/pdf' then 'document.pdf'
    else 'document.docx'
  end;

  insert into public.messages (
    thread_id, sender_role, author_admin_id, channel, direction, kind, body, status
  )
  values (
    p_thread_id,
    'admin',
    auth.uid(),
    'whatsapp',
    'out',
    p_kind,
    case when length(v_caption) > 0 then v_caption else case when p_kind = 'image' then 'Photo' else 'Document' end end,
    'queued'
  )
  returning id into v_message_id;

  insert into public.message_media (
    message_id, thread_id, direction, media_kind, mime_type, byte_size, checksum_sha256,
    storage_path, status, safe_label, retain_until
  )
  values (
    v_message_id,
    p_thread_id,
    'out',
    p_kind,
    v_mime,
    p_byte_size,
    left(coalesce(p_checksum, ''), 128),
    p_storage_path,
    'stored',
    case when p_kind = 'image' then 'Photo' else 'Document' end,
    timezone('utc', now()) + interval '30 days'
  )
  returning id into v_media_id;

  insert into public.whatsapp_outbox (
    identity_id, thread_id, message_id, idempotency_key, payload, status
  )
  values (
    v_identity,
    p_thread_id,
    v_message_id,
    'admin-media:' || p_thread_id::text || ':' || extract(epoch from timezone('utc', now()))::text,
    jsonb_build_object(
      'channel', 'whatsapp',
      'kind', p_kind,
      'caption', v_caption,
      'storageBucket', 'message-media',
      'storagePath', p_storage_path,
      'mimeType', v_mime,
      'safeFilename', v_filename,
      'authorAdminId', auth.uid()
    ),
    'queued'
  )
  returning id into v_outbox_id;

  update public.threads
  set needs_reply = false,
      desk_status = 'waiting_on_buyer',
      updated_at = timezone('utc', now())
  where id = p_thread_id;

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (
    p_thread_id,
    auth.uid(),
    'admin_media',
    jsonb_build_object('message_id', v_message_id, 'kind', p_kind)
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'admin_whatsapp_send_media',
    'message_media',
    v_media_id,
    jsonb_build_object('kind', p_kind, 'byte_size', p_byte_size, 'thread_id', p_thread_id)
  );

  perform public.invoke_process_jobs_cron();

  return jsonb_build_object(
    'ok', true,
    'outbox_id', v_outbox_id,
    'message_id', v_message_id,
    'media_id', v_media_id
  );
end;
$$;

revoke all on function public.admin_whatsapp_send_media(uuid, text, text, integer, text, text, text) from public;
grant execute on function public.admin_whatsapp_send_media(uuid, text, text, integer, text, text, text) to authenticated;
grant execute on function public.admin_whatsapp_send_media(uuid, text, text, integer, text, text, text) to service_role;
