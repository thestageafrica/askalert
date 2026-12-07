-- Prompt 109: profile photo upload, scan, approval pipeline, and app settings.
-- Down: supabase/rollbacks/20260402000001_profile_avatars_p109.down.sql

-- ---------------------------------------------------------------------------
-- 1. App settings table (admin-editable key/value store)
-- ---------------------------------------------------------------------------
create table if not exists public.app_settings (
  key         text primary key,
  value       text,
  updated_by  uuid references auth.users(id) on delete set null,
  updated_at  timestamptz not null default now()
);

-- Seed the assistant avatar URL with an empty default (falls back to static icon).
insert into public.app_settings (key, value)
values ('assistant_avatar_url', '')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. profile_avatar_status enum
-- ---------------------------------------------------------------------------
do $$ begin
  create type public.profile_avatar_status as enum (
    'pending_upload',
    'pending_scan',
    'approved',
    'rejected',
    'needs_review'
  );
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- 3. profile_avatars table
-- ---------------------------------------------------------------------------
create table if not exists public.profile_avatars (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  mode            text not null check (mode in ('buyer', 'vendor')),
  storage_path    text not null,
  status          public.profile_avatar_status not null default 'pending_upload',
  reason_code     text,                -- e.g. 'ocr_contact_found', 'virus_found', 'manual_reject'
  scanned_at      timestamptz,
  reviewed_by     uuid references auth.users(id) on delete set null,
  reviewed_at     timestamptz,
  approved_url    text,                -- public URL after copy to avatars bucket
  bytes           integer,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists profile_avatars_user_mode_idx
  on public.profile_avatars(user_id, mode);

create index if not exists profile_avatars_status_idx
  on public.profile_avatars(status)
  where status in ('pending_scan', 'needs_review');

-- ---------------------------------------------------------------------------
-- 4. Storage buckets
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('avatars-pending', 'avatars-pending', false, 524288, array['image/webp', 'image/jpeg', 'image/png']),
  ('avatars',         'avatars',         true,  524288, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 5. RLS
-- ---------------------------------------------------------------------------
alter table public.profile_avatars enable row level security;
alter table public.app_settings    enable row level security;

-- Users can read their own avatar rows.
create policy "avatar_owner_select"
  on public.profile_avatars for select
  using (auth.uid() = user_id);

-- Users can insert a new pending avatar.
create policy "avatar_owner_insert"
  on public.profile_avatars for insert
  with check (auth.uid() = user_id);

-- Only service role (edge functions) can update avatar rows.
-- (admin access is via service-role key)

-- app_settings: anyone can read (needed for assistant_avatar_url in the client).
create policy "app_settings_public_read"
  on public.app_settings for select
  using (true);

-- Only super admin can write app_settings (enforced in RPC).

-- ---------------------------------------------------------------------------
-- 6. RPC: request_avatar_upload
--    Returns a signed upload URL and inserts a pending row.
--    Rate-limited to 3 uploads per 24 hours per user per mode.
-- ---------------------------------------------------------------------------
create or replace function public.request_avatar_upload(
  p_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_user_id    uuid;
  v_count      integer;
  v_path       text;
  v_avatar_id  uuid;
  v_signed_url text;
  v_expires_in integer := 300; -- 5 minutes
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22000';
  end if;

  -- Rate limit: 3 uploads per 24 h per user per mode.
  select count(*) into v_count
  from public.profile_avatars
  where user_id = v_user_id
    and mode = p_mode
    and created_at > now() - interval '24 hours';

  if v_count >= 3 then
    raise exception 'rate_limit_exceeded' using errcode = '55P03';
  end if;

  v_avatar_id := gen_random_uuid();
  -- Path: {mode}/{user_id}/{avatar_id}.webp — no PII in path.
  v_path := p_mode || '/' || v_user_id::text || '/' || v_avatar_id::text || '.webp';

  insert into public.profile_avatars (id, user_id, mode, storage_path, status)
  values (v_avatar_id, v_user_id, p_mode, v_path, 'pending_upload');

  -- Generate a signed upload URL for the private bucket.
  -- The client uploads directly; we never see the bytes here.
  select storage.create_signed_upload_url('avatars-pending', v_path)
  into v_signed_url;

  return jsonb_build_object(
    'avatar_id',   v_avatar_id,
    'storage_path', v_path,
    'signed_url',  v_signed_url,
    'expires_in',  v_expires_in
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. RPC: complete_avatar_upload
--    Called by the client after the signed URL PUT succeeds.
--    Verifies the object exists and size is within limit, then marks
--    the row as pending_scan and enqueues a job for the edge function.
-- ---------------------------------------------------------------------------
create or replace function public.complete_avatar_upload(
  p_avatar_id uuid
)
returns text
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_avatar  public.profile_avatars;
  v_object  storage.objects;
  v_size    bigint;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  select * into v_avatar
  from public.profile_avatars
  where id = p_avatar_id and user_id = auth.uid()
  for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if v_avatar.status <> 'pending_upload' then
    return v_avatar.status::text;
  end if;

  select * into v_object
  from storage.objects
  where bucket_id = 'avatars-pending' and name = v_avatar.storage_path;

  if not found then
    raise exception 'file_missing' using errcode = 'P0001';
  end if;

  v_size := coalesce((v_object.metadata ->> 'size')::bigint, 0);

  if v_size < 1024 or v_size > 524288 then
    raise exception 'file_rejected' using errcode = 'P0001';
  end if;

  if coalesce(v_object.metadata ->> 'mimetype', '') not in ('image/webp', 'image/jpeg', 'image/png') then
    raise exception 'file_rejected' using errcode = 'P0001';
  end if;

  update public.profile_avatars
  set status = 'pending_scan',
      bytes = v_size,
      updated_at = now()
  where id = p_avatar_id;

  -- Enqueue for the process-avatar edge function via the job queue.
  insert into public.jobs (kind, payload, status)
  values (
    'process_avatar',
    jsonb_build_object('avatar_id', p_avatar_id),
    'pending'
  )
  on conflict do nothing;

  return 'pending_scan';
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. RPC: get_profile_avatar
--    Visibility rules:
--    - vendor photo: returns approved_url if status = approved
--    - buyer photo: returns approved_url only if viewer has a booking with this buyer
--    - null otherwise
-- ---------------------------------------------------------------------------
create or replace function public.get_profile_avatar(
  p_user_id  uuid,
  p_viewer_id uuid default null
)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_avatar   public.profile_avatars;
  v_mode     text;
  v_has_booking boolean;
  v_caller   uuid;
begin
  v_caller := coalesce(p_viewer_id, auth.uid());

  -- Get the most recent approved avatar for this user.
  select * into v_avatar
  from public.profile_avatars
  where user_id = p_user_id
    and status = 'approved'
  order by updated_at desc
  limit 1;

  if not found then
    return null;
  end if;

  v_mode := v_avatar.mode;

  -- Vendor photos are always public (once approved).
  if v_mode = 'vendor' then
    return v_avatar.approved_url;
  end if;

  -- Buyer photo: only visible to a vendor who has a booking with this buyer.
  if v_caller is null then
    return null;
  end if;

  -- Check if caller is the owner (always see own photo).
  if v_caller = p_user_id then
    return v_avatar.approved_url;
  end if;

  -- Check for a booking between buyer (p_user_id) and caller (vendor).
  select exists (
    select 1
    from public.bookings b
    join public.missions m on m.id = b.mission_id
    join public.vendor_profiles vp on vp.id = b.vendor_profile_id
    where m.buyer_user_id = p_user_id
      and vp.user_id = v_caller
      and b.status not in ('cancelled', 'refunded')
  ) into v_has_booking;

  if v_has_booking then
    return v_avatar.approved_url;
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. RPC: get_app_setting (public read of a single setting)
-- ---------------------------------------------------------------------------
create or replace function public.get_app_setting(p_key text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select value from public.app_settings where key = p_key;
$$;

-- ---------------------------------------------------------------------------
-- 10. RPC: set_app_setting (super admin only)
-- ---------------------------------------------------------------------------
create or replace function public.set_app_setting(p_key text, p_value text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  -- Require admin_super role.
  select role into v_role
  from public.user_roles
  where user_id = auth.uid()
    and role = 'admin_super'
  limit 1;

  if v_role is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.app_settings (key, value, updated_by, updated_at)
  values (p_key, p_value, auth.uid(), now())
  on conflict (key) do update
    set value = excluded.value,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. RPC: list_avatar_queue (admin moderation queue)
-- ---------------------------------------------------------------------------
create or replace function public.list_avatar_queue(
  p_status text default 'needs_review',
  p_limit  integer default 50
)
returns table (
  id           uuid,
  user_id      uuid,
  mode         text,
  storage_path text,
  status       text,
  reason_code  text,
  scanned_at   timestamptz,
  created_at   timestamptz,
  display_name text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  -- Require admin role.
  if not exists (
    select 1 from public.user_roles
    where user_id = auth.uid()
      and role in ('admin_super', 'admin_operations', 'admin_support')
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    a.id,
    a.user_id,
    a.mode,
    a.storage_path,
    a.status::text,
    a.reason_code,
    a.scanned_at,
    a.created_at,
    p.display_name
  from public.profile_avatars a
  left join public.profiles p on p.id = a.user_id
  where a.status = p_status::public.profile_avatar_status
  order by a.created_at asc
  limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- 12. RPC: decide_avatar (admin approve/reject)
-- ---------------------------------------------------------------------------
create or replace function public.decide_avatar(
  p_avatar_id  uuid,
  p_decision   text,  -- 'approve' or 'reject'
  p_reason     text default null
)
returns void
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_avatar  public.profile_avatars;
  v_dest    text;
  v_public_url text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  if not exists (
    select 1 from public.user_roles
    where user_id = auth.uid()
      and role in ('admin_super', 'admin_operations', 'admin_support')
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_decision not in ('approve', 'reject') then
    raise exception 'invalid_decision' using errcode = '22000';
  end if;

  select * into v_avatar
  from public.profile_avatars
  where id = p_avatar_id
  for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if p_decision = 'approve' then
    -- Copy object from avatars-pending to avatars bucket.
    v_dest := v_avatar.storage_path;
    -- storage.copy_object is not available in all Supabase versions;
    -- the edge function does the actual copy. Here we just mark approved
    -- with a constructed public URL and let the edge function copy on its
    -- next sweep, or the object was already copied by the auto-approve path.
    v_public_url := 'avatars/' || v_avatar.storage_path;

    update public.profile_avatars
    set status = 'approved',
        reason_code = null,
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        approved_url = v_public_url,
        updated_at = now()
    where id = p_avatar_id;

    -- Update the profile's avatar_url.
    update public.profiles
    set avatar_url = v_public_url
    where id = v_avatar.user_id;

  else
    update public.profile_avatars
    set status = 'rejected',
        reason_code = coalesce(p_reason, 'manual_reject'),
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        updated_at = now()
    where id = p_avatar_id;
  end if;

  -- Audit log.
  insert into public.audit_log (admin_user_id, action, record_id, notes)
  values (
    auth.uid(),
    'avatar_' || p_decision,
    p_avatar_id,
    coalesce(p_reason, '')
  )
  on conflict do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- 13. Grants
-- ---------------------------------------------------------------------------
grant execute on function public.request_avatar_upload(text)         to authenticated;
grant execute on function public.complete_avatar_upload(uuid)        to authenticated;
grant execute on function public.get_profile_avatar(uuid, uuid)      to authenticated, anon;
grant execute on function public.get_app_setting(text)               to authenticated, anon;
grant execute on function public.set_app_setting(text, text)         to authenticated;
grant execute on function public.list_avatar_queue(text, integer)    to authenticated;
grant execute on function public.decide_avatar(uuid, text, text)     to authenticated;

grant select on public.app_settings to authenticated, anon;
grant select, insert on public.profile_avatars to authenticated;

-- Storage policies for avatars-pending (authenticated upload only).
create policy "avatar_pending_upload"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'avatars-pending');

create policy "avatar_pending_owner_read"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'avatars-pending'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- avatars bucket is public — no policy needed for SELECT (public bucket).
create policy "avatar_public_read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'avatars');
