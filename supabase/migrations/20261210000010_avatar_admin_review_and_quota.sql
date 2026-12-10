-- Avatar admin review wiring + upload quota countdown.
-- 1) Admin notify when a photo enters needs_review
-- 2) decide_avatar accepts a real public URL + user notify on decide
-- 3) avatar_upload_quota + rate_limit detail with next_allowed_at
-- 4) Admin storage policies for preview/publish
-- Down: supabase/rollbacks/20261210000010_avatar_admin_review_and_quota.down.sql

-- ---------------------------------------------------------------------------
-- Templates for buyer/vendor in-app notify after admin decide
-- ---------------------------------------------------------------------------
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels)
values
  ('avatar.approved', null,
   'Photo approved',
   'Your profile photo is now live.',
   'mode:plan',
   '["in_app","push"]'::jsonb),
  ('avatar.rejected', null,
   'Photo not approved',
   'Please upload a clear headshot with no text, logos or contact details.',
   'mode:plan',
   '["in_app","push"]'::jsonb)
on conflict (event_key) do update
  set title_tmpl = excluded.title_tmpl,
      body_tmpl  = excluded.body_tmpl,
      deep_link  = excluded.deep_link,
      channels   = excluded.channels;

-- Fix deep links to account pages (mode rewrite in notify handles /app → /vendor).
update public.notification_templates
   set deep_link = '/app/account/'
 where event_key in ('avatar.approved', 'avatar.rejected');

-- ---------------------------------------------------------------------------
-- Trigger: alert admins when a photo needs review
-- ---------------------------------------------------------------------------
create or replace function public.trg_avatar_needs_review_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'needs_review'
     and (tg_op = 'INSERT' or old.status is distinct from 'needs_review') then
    if to_regclass('public.admin_notifications') is not null then
      insert into public.admin_notifications (
        type, severity, title, body,
        entity_type, entity_id, deep_link, dedupe_key, audience
      )
      values (
        'system',
        'warn',
        'Profile photo needs review',
        'A ' || new.mode || ' profile photo was flagged for manual review.',
        'profile_avatar',
        new.id::text,
        '/avatars/',
        'avatar_review:' || new.id::text,
        'all'
      )
      on conflict (dedupe_key) do nothing;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_avatar_needs_review_notify on public.profile_avatars;
create trigger trg_avatar_needs_review_notify
  after insert or update of status on public.profile_avatars
  for each row
  execute function public.trg_avatar_needs_review_notify();

-- Backfill admin alerts for anything already waiting.
insert into public.admin_notifications (
  type, severity, title, body,
  entity_type, entity_id, deep_link, dedupe_key, audience
)
select
  'system',
  'warn',
  'Profile photo needs review',
  'A ' || a.mode || ' profile photo was flagged for manual review.',
  'profile_avatar',
  a.id::text,
  '/avatars/',
  'avatar_review:' || a.id::text,
  'all'
from public.profile_avatars a
where a.status = 'needs_review'
on conflict (dedupe_key) do nothing;

-- ---------------------------------------------------------------------------
-- Quota helper + clearer rate-limit error
-- ---------------------------------------------------------------------------
create or replace function public.avatar_upload_quota(p_mode text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_mode  text := coalesce(nullif(trim(p_mode), ''), 'buyer');
  v_used  integer := 0;
  v_next  timestamptz;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if v_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22000';
  end if;

  select count(*)::integer,
         min(created_at) + interval '24 hours'
    into v_used, v_next
    from public.profile_avatars
   where user_id = v_uid
     and mode = v_mode
     and created_at > timezone('utc', now()) - interval '24 hours';

  return jsonb_build_object(
    'mode', v_mode,
    'limit', 3,
    'used', coalesce(v_used, 0),
    'remaining', greatest(0, 3 - coalesce(v_used, 0)),
    'window_hours', 24,
    'next_allowed_at', case when coalesce(v_used, 0) >= 3 then v_next else null end
  );
end;
$$;

revoke all on function public.avatar_upload_quota(text) from public, anon;
grant execute on function public.avatar_upload_quota(text) to authenticated;

create or replace function public.request_avatar_upload(
  p_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = public, storage, extensions
as $$
declare
  v_user_id    uuid;
  v_count      integer;
  v_path       text;
  v_avatar_id  uuid;
  v_signed_url text;
  v_token      text;
  v_expires_in integer := 300;
  v_err        text;
  v_next       timestamptz;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22000';
  end if;

  select count(*)::integer,
         min(created_at) + interval '24 hours'
    into v_count, v_next
    from public.profile_avatars
   where user_id = v_user_id
     and mode = p_mode
     and created_at > timezone('utc', now()) - interval '24 hours';

  if coalesce(v_count, 0) >= 3 then
    raise exception 'rate_limit_exceeded'
      using errcode = '55P03',
            detail = jsonb_build_object(
              'next_allowed_at', v_next,
              'used', v_count,
              'limit', 3
            )::text;
  end if;

  v_avatar_id := gen_random_uuid();
  v_path := p_mode || '/' || v_user_id::text || '/' || v_avatar_id::text || '.webp';

  insert into public.profile_avatars (id, user_id, mode, storage_path, status)
  values (v_avatar_id, v_user_id, p_mode, v_path, 'pending_upload');

  begin
    select r.signed_url, r.token
      into v_signed_url, v_token
      from storage.create_signed_upload_url('avatars-pending', v_path) as r(signed_url text, token text);
  exception
    when undefined_function then
      v_signed_url := null;
      v_token := null;
      v_err := 'signed_upload_fn_missing';
    when others then
      v_signed_url := null;
      v_token := null;
      v_err := SQLERRM;
  end;

  if v_signed_url is not null and left(v_signed_url, 1) = '/' then
    v_signed_url := rtrim(current_setting('app.settings.supabase_url', true), '/')
                    || '/storage/v1' || v_signed_url;
    if v_signed_url not like 'http%' then
      v_signed_url := null;
    end if;
  end if;

  return jsonb_build_object(
    'avatar_id',    v_avatar_id,
    'storage_path', v_path,
    'signed_url',   v_signed_url,
    'token',        v_token,
    'expires_in',   v_expires_in,
    'error',        v_err
  );
end;
$$;

revoke all on function public.request_avatar_upload(text) from public, anon;
grant execute on function public.request_avatar_upload(text) to authenticated;

-- ---------------------------------------------------------------------------
-- decide_avatar: accept published public URL; notify the user
-- ---------------------------------------------------------------------------
create or replace function public.decide_avatar(
  p_avatar_id    uuid,
  p_decision     text,
  p_reason_code  text default null,
  p_approved_url text default null
)
returns void
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_avatar     public.profile_avatars;
  v_public_url text;
  v_base       text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'invalid_decision' using errcode = '22000';
  end if;

  select * into v_avatar
  from public.profile_avatars
  where id = p_avatar_id
  for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if p_decision = 'approved' then
    v_public_url := nullif(trim(coalesce(p_approved_url, '')), '');
    if v_public_url is null then
      select nullif(trim(value), '') into v_base
        from public.app_runtime_config
       where key = 'supabase_url'
       limit 1;
      if v_base is null then
        select nullif(trim(value), '') into v_base
          from public.app_runtime_config
         where key = 'public_supabase_url'
         limit 1;
      end if;
      if v_base is not null then
        v_public_url := rtrim(v_base, '/') || '/storage/v1/object/public/avatars/' || v_avatar.storage_path;
      else
        v_public_url := v_avatar.storage_path;
      end if;
    end if;

    update public.profile_avatars
    set status = 'approved',
        reason_code = null,
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        approved_url = v_public_url,
        updated_at = now()
    where id = p_avatar_id;

    update public.profiles
    set avatar_url = v_public_url
    where id = v_avatar.user_id;

    begin
      perform public.notify(
        p_user_id    := v_avatar.user_id::text,
        p_mode       := v_avatar.mode,
        p_event_key  := 'avatar.approved',
        p_params     := '{}'::jsonb,
        p_deep_link  := case when v_avatar.mode = 'vendor' then '/vendor/account/' else '/app/account/' end,
        p_dedupe_key := 'avatar.approved:' || p_avatar_id::text
      );
    exception when others then null;
    end;

  else
    update public.profile_avatars
    set status = 'rejected',
        reason_code = coalesce(p_reason_code, 'manual_reject'),
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        updated_at = now()
    where id = p_avatar_id;

    begin
      perform public.notify(
        p_user_id    := v_avatar.user_id::text,
        p_mode       := v_avatar.mode,
        p_event_key  := 'avatar.rejected',
        p_params     := '{}'::jsonb,
        p_deep_link  := case when v_avatar.mode = 'vendor' then '/vendor/account/' else '/app/account/' end,
        p_dedupe_key := 'avatar.rejected:' || p_avatar_id::text
      );
    exception when others then null;
    end;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'avatar_' || p_decision,
    'profile_avatars',
    p_avatar_id,
    jsonb_build_object('reason_code', p_reason_code)
  );
end;
$$;

-- Drop old 3-arg signature if present, keep 4-arg with default.
drop function if exists public.decide_avatar(uuid, text, text);
revoke all on function public.decide_avatar(uuid, text, text, text) from public, anon;
grant execute on function public.decide_avatar(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: admins can preview pending photos and publish to public bucket
-- ---------------------------------------------------------------------------
drop policy if exists "avatar_pending_admin_read" on storage.objects;
create policy "avatar_pending_admin_read"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'avatars-pending'
    and public.is_admin()
  );

drop policy if exists "avatar_public_admin_write" on storage.objects;
create policy "avatar_public_admin_write"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and public.is_admin()
  );

drop policy if exists "avatar_public_admin_update" on storage.objects;
create policy "avatar_public_admin_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'avatars' and public.is_admin())
  with check (bucket_id = 'avatars' and public.is_admin());
