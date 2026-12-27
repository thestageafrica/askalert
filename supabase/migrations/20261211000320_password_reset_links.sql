-- Our own reset links: one use, 30 minutes, only the hash kept. Any password change voids the others.

create table if not exists public.password_reset_tokens (
  token_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);
create index if not exists password_reset_tokens_user_idx on public.password_reset_tokens (user_id);
alter table public.password_reset_tokens enable row level security;
revoke all on table public.password_reset_tokens from anon, authenticated;
grant select, insert, update, delete on table public.password_reset_tokens to service_role;
drop policy if exists password_reset_tokens_service on public.password_reset_tokens;
create policy password_reset_tokens_service on public.password_reset_tokens for all to service_role using (true) with check (true);

create or replace function public.password_reset_issue(p_email text, p_token_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select id into v_user from auth.users where lower(email) = lower(p_email) limit 1;
  if v_user is null then
    return false;
  end if;
  -- Only the newest link works.
  delete from public.password_reset_tokens where user_id = v_user;
  insert into public.password_reset_tokens (token_hash, user_id, expires_at)
  values (p_token_hash, v_user, timezone('utc', now()) + interval '30 minutes');
  return true;
end;
$$;

-- The account for a live link, once. Null for a used, expired or unknown one.
create or replace function public.password_reset_consume(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  update public.password_reset_tokens set used_at = timezone('utc', now())
   where token_hash = p_token_hash and used_at is null and expires_at > timezone('utc', now())
   returning user_id into v_user;
  if v_user is null then
    return null;
  end if;
  return (select jsonb_build_object('id', u.id, 'email', u.email) from auth.users u where u.id = v_user);
end;
$$;

create or replace function public.password_reset_void()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.password_reset_tokens where user_id = new.id and used_at is null;
  return null;
end;
$$;
drop trigger if exists on_password_change_void_reset_links on auth.users;
create trigger on_password_change_void_reset_links after update of encrypted_password on auth.users
for each row when (old.encrypted_password is distinct from new.encrypted_password)
execute function public.password_reset_void();

revoke all on function public.password_reset_issue(text, text), public.password_reset_consume(text), public.password_reset_void()
  from public, anon, authenticated;
grant execute on function public.password_reset_issue(text, text), public.password_reset_consume(text) to service_role;

notify pgrst, 'reload schema';
