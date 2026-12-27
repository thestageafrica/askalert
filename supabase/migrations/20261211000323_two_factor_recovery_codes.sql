-- One-time recovery codes for two-factor. Only salted hashes are kept. Using one lets that one session through the
-- second step (mfa_session_passes, migration 322).

create table if not exists public.mfa_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  salt text not null,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);
create index if not exists mfa_recovery_codes_user_idx on public.mfa_recovery_codes (user_id);
alter table public.mfa_recovery_codes enable row level security;
revoke all on public.mfa_recovery_codes from public, anon, authenticated;

-- A new set; the old one stops working.
create or replace function public.mfa_recovery_replace(p_user_id uuid, p_salt text, p_hashes text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  delete from public.mfa_recovery_codes where user_id = p_user_id;
  insert into public.mfa_recovery_codes (user_id, salt, code_hash) select p_user_id, p_salt, h from unnest(p_hashes) h;
end;
$$;

create or replace function public.mfa_recovery_salt(p_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return (select salt from public.mfa_recovery_codes where user_id = p_user_id and used_at is null limit 1);
end;
$$;

create or replace function public.mfa_recovery_use(p_user_id uuid, p_code_hash text, p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  update public.mfa_recovery_codes set used_at = timezone('utc', now())
   where user_id = p_user_id and code_hash = p_code_hash and used_at is null
   returning id into v_used;
  if v_used is null then
    return false;
  end if;
  if p_session_id is not null then
    insert into public.mfa_session_passes (session_id, user_id) values (p_session_id, p_user_id) on conflict (session_id) do nothing;
  end if;
  return true;
end;
$$;

-- When two-factor is turned off or reset.
create or replace function public.mfa_clear(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  delete from public.mfa_recovery_codes where user_id = p_user_id;
  delete from public.mfa_session_passes where user_id = p_user_id;
end;
$$;

revoke all on function public.mfa_recovery_replace(uuid, text, text[]), public.mfa_recovery_salt(uuid),
  public.mfa_recovery_use(uuid, text, uuid), public.mfa_clear(uuid) from public, anon, authenticated;
grant execute on function public.mfa_recovery_replace(uuid, text, text[]), public.mfa_recovery_salt(uuid),
  public.mfa_recovery_use(uuid, text, uuid), public.mfa_clear(uuid) to service_role;

notify pgrst, 'reload schema';
