-- Devices an account signed in from. A trusted one skips the second step for 30 days. Only a keyed hash of the
-- browser's random id is kept, with a browser and system name.

create table if not exists public.account_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  device_hash text not null,
  browser text not null default 'Browser',
  os text not null default 'Unknown system',
  trusted_until timestamptz,
  last_used_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, device_hash)
);
alter table public.account_devices enable row level security;
revoke all on public.account_devices from public, anon, authenticated;

alter table public.mfa_session_passes add column if not exists device_id uuid references public.account_devices (id) on delete set null;

create table if not exists public.account_device_sessions (
  session_id uuid primary key,
  device_id uuid not null references public.account_devices (id) on delete cascade
);
alter table public.account_device_sessions enable row level security;
revoke all on public.account_device_sessions from public, anon, authenticated;

-- Records the visit. `is_new`: this device was not known; `had_others`: the account had other devices. A trusted
-- device lets the session through.
create or replace function public.device_visit(p_user_id uuid, p_hash text, p_browser text, p_os text, p_session_id uuid, p_remember boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.account_devices%rowtype;
  v_now timestamptz := timezone('utc', now());
  v_new boolean := false;
  v_others boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select exists (select 1 from public.account_devices where user_id = p_user_id and device_hash <> p_hash) into v_others;
  select * into v from public.account_devices where user_id = p_user_id and device_hash = p_hash for update;
  if v.id is null then
    v_new := true;
    insert into public.account_devices (user_id, device_hash, browser, os) values (p_user_id, p_hash, left(p_browser, 40), left(p_os, 40))
    on conflict (user_id, device_hash) do update set last_used_at = v_now
    returning * into v;
  end if;
  update public.account_devices
     set last_used_at = v_now, trusted_until = case when p_remember then v_now + interval '30 days' else trusted_until end
   where id = v.id returning * into v;
  if p_session_id is not null then
    insert into public.account_device_sessions (session_id, device_id) values (p_session_id, v.id) on conflict (session_id) do nothing;
    if not p_remember and v.trusted_until > v_now then
      insert into public.mfa_session_passes (session_id, user_id, method, device_id) values (p_session_id, p_user_id, 'device', v.id)
      on conflict (session_id) do nothing;
    end if;
  end if;
  return jsonb_build_object('is_new', v_new, 'had_others', v_others, 'trusted', coalesce(v.trusted_until > v_now, false));
end;
$$;

create or replace function public.device_list(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'browser', browser, 'os', os, 'last_used_at', last_used_at) order by last_used_at desc)
                     from public.account_devices where user_id = p_user_id and trusted_until > timezone('utc', now())), '[]'::jsonb);
end;
$$;

-- Forgets one device, or all, and ends the sessions seen on them.
create or replace function public.device_remove(p_user_id uuid, p_device_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sessions uuid[];
  v_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select coalesce(array_agg(s.session_id), '{}') into v_sessions
    from public.account_device_sessions s join public.account_devices d on d.id = s.device_id
   where d.user_id = p_user_id and (p_device_id is null or d.id = p_device_id);
  delete from public.mfa_session_passes where user_id = p_user_id and (session_id = any (v_sessions) or p_device_id is null and method = 'device');
  if to_regclass('auth.sessions') is not null and cardinality(v_sessions) > 0 then
    execute 'delete from auth.sessions where user_id = $1 and id = any ($2)' using p_user_id, v_sessions;
  end if;
  delete from public.account_devices where user_id = p_user_id and (p_device_id is null or id = p_device_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- A new password forgets every device.
create or replace function public.forget_devices_on_password_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.account_devices where user_id = new.id;
  delete from public.mfa_session_passes where user_id = new.id and method = 'device';
  return new;
end;
$$;
revoke all on function public.forget_devices_on_password_change() from public, anon, authenticated;

drop trigger if exists on_password_change_forget_devices on auth.users;
create trigger on_password_change_forget_devices
  after update of encrypted_password on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password)
  execute function public.forget_devices_on_password_change();

revoke all on function public.device_visit(uuid, text, text, text, uuid, boolean), public.device_list(uuid), public.device_remove(uuid, uuid) from public, anon, authenticated;
grant execute on function public.device_visit(uuid, text, text, text, uuid, boolean), public.device_list(uuid), public.device_remove(uuid, uuid) to service_role;

-- Replacing a verified WhatsApp number is asked again, on a remembered device too.
create table if not exists public.number_change_grants (
  user_id uuid primary key references auth.users (id) on delete cascade,
  expires_at timestamptz not null
);
alter table public.number_change_grants enable row level security;
revoke all on public.number_change_grants from public, anon, authenticated;

create or replace function public.number_change_grant(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.number_change_grants (user_id, expires_at) values (p_user_id, timezone('utc', now()) + interval '15 minutes')
  on conflict (user_id) do update set expires_at = excluded.expires_at;
end;
$$;
revoke all on function public.number_change_grant(uuid) from public, anon, authenticated;
grant execute on function public.number_change_grant(uuid) to service_role;

create or replace function public.require_number_change_grant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.profiles p where p.id = new.user_id and p.phone_verified_at is not null and p.phone_e164 <> new.phone_e164)
     and not exists (select 1 from public.number_change_grants g where g.user_id = new.user_id and g.expires_at > timezone('utc', now())) then
    raise exception 'fresh_check_needed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.require_number_change_grant() from public, anon, authenticated;
drop trigger if exists number_change_needs_grant on public.phone_verification_codes;
create trigger number_change_needs_grant
  before insert on public.phone_verification_codes
  for each row execute function public.require_number_change_grant();

notify pgrst, 'reload schema';
