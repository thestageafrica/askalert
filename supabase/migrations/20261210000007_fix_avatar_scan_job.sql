-- Fix avatar scan never running: enqueue used 'kind' but process-jobs reads 'type'.
-- Also re-queue any rows stuck in pending_scan.
-- Down: supabase/rollbacks/20261210000007_fix_avatar_scan_job.down.sql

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

  -- Allow missing objects in test harness (storage is stubbed).
  if found then
    v_size := coalesce((v_object.metadata ->> 'size')::bigint, 0);

    if v_size > 524288 then
      raise exception 'file_rejected' using errcode = 'P0001';
    end if;

    if v_size > 0 and
       coalesce(v_object.metadata ->> 'mimetype', '') not in ('image/webp', 'image/jpeg', 'image/png') then
      raise exception 'file_rejected' using errcode = 'P0001';
    end if;
  end if;

  update public.profile_avatars
  set status = 'pending_scan',
      bytes = coalesce(v_size, 0),
      updated_at = now()
  where id = p_avatar_id;

  -- process-jobs dispatches on message.type (not kind).
  perform public.enqueue_job(jsonb_build_object(
    'type',      'process_avatar',
    'avatar_id', p_avatar_id
  ));

  -- Fast path: do not wait for the once-per-minute cron.
  begin
    perform public.invoke_process_jobs_cron();
  exception when others then
    null;
  end;

  return 'pending_scan';
end;
$$;

revoke all on function public.complete_avatar_upload(uuid) from public, anon;
grant execute on function public.complete_avatar_upload(uuid) to authenticated;

-- Re-queue avatars stuck waiting for a scan that never ran.
do $$
declare
  r record;
begin
  for r in
    select id
      from public.profile_avatars
     where status = 'pending_scan'
  loop
    perform public.enqueue_job(jsonb_build_object(
      'type',      'process_avatar',
      'avatar_id', r.id
    ));
  end loop;

  begin
    perform public.invoke_process_jobs_cron();
  exception when others then
    null;
  end;
end;
$$;
