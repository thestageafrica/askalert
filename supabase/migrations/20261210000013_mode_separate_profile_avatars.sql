-- Keep buyer and vendor profile photos separate.
-- 1) get_my_profile_avatar(mode) — approved URL for the signed-in user + mode
-- 2) get_profile_avatar prefers buyer when mode is unspecified (no cross-mode leak)
-- 3) decide_avatar only writes profiles.avatar_url for buyer mode
-- Down: supabase/rollbacks/20261210000013_mode_separate_profile_avatars.down.sql

create or replace function public.get_my_profile_avatar(p_mode text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_mode text := coalesce(nullif(trim(p_mode), ''), 'buyer');
  v_url  text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if v_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22000';
  end if;

  select a.approved_url
    into v_url
    from public.profile_avatars a
   where a.user_id = v_uid
     and a.mode = v_mode
     and a.status = 'approved'
     and a.approved_url is not null
   order by coalesce(a.reviewed_at, a.updated_at, a.created_at) desc
   limit 1;

  return v_url;
end;
$$;

revoke all on function public.get_my_profile_avatar(text) from public, anon;
grant execute on function public.get_my_profile_avatar(text) to authenticated;

create or replace function public.get_profile_avatar(
  p_user_id   uuid,
  p_viewer_id uuid default null
)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_avatar      public.profile_avatars;
  v_mode        text;
  v_has_booking boolean;
  v_caller      uuid;
begin
  v_caller := coalesce(p_viewer_id, auth.uid());

  -- Prefer buyer photo for generic lookups so a newer vendor photo cannot replace it.
  select * into v_avatar
    from public.profile_avatars
   where user_id = p_user_id
     and status = 'approved'
   order by case mode when 'buyer' then 0 else 1 end,
            coalesce(reviewed_at, updated_at, created_at) desc
   limit 1;

  if not found then
    return null;
  end if;

  v_mode := v_avatar.mode;

  if v_mode = 'vendor' then
    return v_avatar.approved_url;
  end if;

  if v_caller is null then
    return null;
  end if;

  if v_caller = p_user_id then
    return v_avatar.approved_url;
  end if;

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

revoke all on function public.get_profile_avatar(uuid, uuid) from public, anon;
grant execute on function public.get_profile_avatar(uuid, uuid) to authenticated, anon;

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

    -- Shared profiles.avatar_url is buyer-mode only so vendor photos do not leak into buyer UI.
    if v_avatar.mode = 'buyer' then
      update public.profiles
         set avatar_url = v_public_url
       where id = v_avatar.user_id;
    end if;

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
    jsonb_build_object('reason_code', p_reason_code, 'mode', v_avatar.mode)
  );
end;
$$;

revoke all on function public.decide_avatar(uuid, text, text, text) from public, anon;
grant execute on function public.decide_avatar(uuid, text, text, text) to authenticated, service_role;

-- If profiles.avatar_url currently holds a vendor-only photo, clear it when a
-- buyer approved photo is missing so buyer chrome does not keep showing vendor art.
update public.profiles p
   set avatar_url = buyer.approved_url
  from (
    select distinct on (user_id) user_id, approved_url
      from public.profile_avatars
     where mode = 'buyer' and status = 'approved' and approved_url is not null
     order by user_id, coalesce(reviewed_at, updated_at, created_at) desc
  ) buyer
 where p.id = buyer.user_id;

update public.profiles p
   set avatar_url = null
 where p.avatar_url is not null
   and not exists (
     select 1 from public.profile_avatars a
      where a.user_id = p.id
        and a.mode = 'buyer'
        and a.status = 'approved'
        and a.approved_url = p.avatar_url
   )
   and exists (
     select 1 from public.profile_avatars a
      where a.user_id = p.id
        and a.mode = 'vendor'
        and a.status = 'approved'
        and a.approved_url = p.avatar_url
   );
