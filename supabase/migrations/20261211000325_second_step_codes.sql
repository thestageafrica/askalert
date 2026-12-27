-- A password alone never reaches data: an account without an authenticator must also pass an emailed or WhatsApp
-- code. And only an authenticator set up in a session that had already passed counts, so someone holding only the
-- password cannot enrol their own and walk in.

create table if not exists public.mfa_approved_factors (
  factor_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now())
);
alter table public.mfa_approved_factors enable row level security;
revoke all on public.mfa_approved_factors from public, anon, authenticated;

-- Authenticators that existed before this rule keep working.
insert into public.mfa_approved_factors (factor_id, user_id)
  select id, user_id from auth.mfa_factors where status::text = 'verified'
  on conflict (factor_id) do nothing;

alter table public.mfa_session_passes add column if not exists method text not null default 'recovery';

-- aal2 counts when the authenticator behind it is one we saw being set up properly.
create or replace function public.aal2_trusted(p_user_id uuid, p_aal text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(p_aal, '') = 'aal2' and (
    exists (select 1 from auth.mfa_factors f join public.mfa_approved_factors a on a.factor_id = f.id
             where f.user_id = p_user_id and f.status::text = 'verified')
    or not exists (select 1 from auth.mfa_factors f where f.user_id = p_user_id and f.status::text = 'verified'));
$$;
revoke all on function public.aal2_trusted(uuid, text) from public, anon, authenticated;

-- ok: may act. need: what is still owed ('totp' or 'code').
create or replace function public.second_step_state(p_user_id uuid, p_session_id uuid, p_aal text, p_password boolean)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with s as (
    select exists (select 1 from auth.mfa_factors f join public.mfa_approved_factors a on a.factor_id = f.id
                    where f.user_id = p_user_id and f.status::text = 'verified') as enrolled,
           public.second_step_passed(p_user_id, p_session_id) as passed,
           public.aal2_trusted(p_user_id, p_aal) as strong)
  select jsonb_build_object(
           'ok', passed or strong or (not enrolled and not p_password),
           'need', case when passed or strong then null when enrolled then 'totp' when p_password then 'code' end)
    from s;
$$;
revoke all on function public.second_step_state(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.second_step_state(uuid, uuid, text, boolean) to service_role;

create or replace function public.jwt_used_password()
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce((auth.jwt() -> 'amr') @> '[{"method":"password"}]'::jsonb, false);
$$;
revoke all on function public.jwt_used_password() from public, anon;
grant execute on function public.jwt_used_password() to authenticated, service_role;

create or replace function public.second_step_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and coalesce((public.second_step_state(
    auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid, auth.jwt() ->> 'aal', public.jwt_used_password()) ->> 'ok')::boolean, false);
$$;

-- Staff: the authenticator, or one of its recovery codes. A code by email or a remembered device is not enough.
create or replace function public.staff_step_ok(p_user_id uuid, p_session_id uuid, p_aal text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.aal2_trusted(p_user_id, p_aal)
    or exists (select 1 from public.mfa_session_passes p
                where p.user_id = p_user_id and p.session_id = p_session_id and p.method = 'recovery');
$$;
revoke all on function public.staff_step_ok(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.staff_step_ok(uuid, uuid, text) to service_role;

create or replace function public.staff_session_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and public.staff_step_ok(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid, auth.jwt() ->> 'aal');
$$;

-- Called by the server once it has checked the first code of an authenticator set up in a passed session.
create or replace function public.mfa_approve_factor(p_user_id uuid, p_factor_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.mfa_approved_factors (factor_id, user_id) values (p_factor_id, p_user_id) on conflict (factor_id) do nothing;
end;
$$;

-- Six digits by email. Three sends in ten minutes, each valid ten minutes, one use.
create table if not exists public.login_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);
create index if not exists login_codes_user_idx on public.login_codes (user_id, created_at desc);
alter table public.login_codes enable row level security;
revoke all on public.login_codes from public, anon, authenticated;

create or replace function public.login_code_issue(p_user_id uuid, p_code_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('login_code:' || p_user_id::text));
  delete from public.login_codes where user_id = p_user_id and created_at < v_now - interval '1 day';
  if (select count(*) from public.login_codes where user_id = p_user_id and created_at > v_now - interval '10 minutes') >= 3 then
    return false;
  end if;
  update public.login_codes set used_at = v_now where user_id = p_user_id and used_at is null;
  insert into public.login_codes (user_id, code_hash, expires_at) values (p_user_id, p_code_hash, v_now + interval '10 minutes');
  return true;
end;
$$;

-- A right code is spent and lets that one session through.
create or replace function public.login_code_consume(p_user_id uuid, p_code_hash text, p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  update public.login_codes set used_at = timezone('utc', now())
   where user_id = p_user_id and code_hash = p_code_hash and used_at is null and expires_at > timezone('utc', now())
   returning id into v_id;
  if v_id is null or p_session_id is null then
    return false;
  end if;
  insert into public.mfa_session_passes (session_id, user_id, method) values (p_session_id, p_user_id, 'email_code')
    on conflict (session_id) do nothing;
  return true;
end;
$$;

-- A session the server made itself for a person who had already passed (after a password change).
create or replace function public.second_step_grant(p_user_id uuid, p_session_id uuid, p_method text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.mfa_session_passes (session_id, user_id, method) values (p_session_id, p_user_id, p_method)
    on conflict (session_id) do nothing;
end;
$$;

-- Authenticators nobody vouched for. Removed once the person has passed, so they can set up their own.
create or replace function public.mfa_unapproved_factors(p_user_id uuid)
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
  return coalesce((select jsonb_agg(f.id) from auth.mfa_factors f
     where f.user_id = p_user_id and f.status::text = 'verified'
       and not exists (select 1 from public.mfa_approved_factors a where a.factor_id = f.id)), '[]'::jsonb);
end;
$$;
revoke all on function public.mfa_unapproved_factors(uuid) from public, anon, authenticated;
grant execute on function public.mfa_unapproved_factors(uuid) to service_role;

revoke all on function public.mfa_approve_factor(uuid, uuid), public.login_code_issue(uuid, text),
  public.login_code_consume(uuid, text, uuid), public.second_step_grant(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.mfa_approve_factor(uuid, uuid), public.login_code_issue(uuid, text),
  public.login_code_consume(uuid, text, uuid), public.second_step_grant(uuid, uuid, text) to service_role;

notify pgrst, 'reload schema';
