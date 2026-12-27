-- Signing in by sending "LOGIN 123456" to AskAlert. The page holds a random attempt id, the number is the sender's,
-- and nothing lets anyone in until the owner of that number replies 1. Browser and place live only as long as the
-- attempt.

create table if not exists public.wa_logins (
  id uuid primary key default gen_random_uuid(),
  attempt_hash text not null unique,
  code_hash text not null,
  purpose text not null check (purpose in ('signin', 'second_step', 'recovery')),
  user_id uuid references auth.users (id) on delete cascade,
  session_id uuid,
  browser text,
  os text,
  place text,
  source_hash text not null,
  status text not null default 'waiting' check (status in ('waiting', 'asked', 'allowed', 'blocked')),
  code_wamid text,
  reply_wamid text,
  expires_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now())
);
create unique index if not exists wa_logins_waiting_code on public.wa_logins (code_hash) where status = 'waiting';
alter table public.wa_logins enable row level security;
revoke all on public.wa_logins from public, anon, authenticated;

create or replace function public.wa_login_owner(p_phone text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.id from public.profiles p where p.phone_e164 = p_phone and p.phone_verified_at is not null limit 1;
$$;
revoke all on function public.wa_login_owner(text) from public, anon, authenticated;

-- 'ok', 'limited' (this source was blocked, or has too many open) or 'collision' (try another code).
create or replace function public.wa_login_start(
  p_attempt_hash text, p_code_hash text, p_purpose text, p_user_id uuid, p_session_id uuid,
  p_browser text, p_os text, p_place text, p_source_hash text
)
returns text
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
  delete from public.wa_logins where expires_at < v_now;
  if exists (select 1 from public.auth_throttle where key_hash = p_source_hash and locked_until > v_now)
     or (select count(*) from public.wa_logins where source_hash = p_source_hash) >= 5 then
    return 'limited';
  end if;
  begin
    insert into public.wa_logins (attempt_hash, code_hash, purpose, user_id, session_id, browser, os, place, source_hash, expires_at)
    values (p_attempt_hash, p_code_hash, p_purpose, p_user_id, p_session_id, left(p_browser, 40), left(p_os, 40), left(p_place, 60), p_source_hash,
            v_now + interval '5 minutes');
  exception when unique_violation then
    return 'collision';
  end;
  return 'ok';
end;
$$;

-- The code arrived from a number. `ask`: tell them where the sign-in is from and wait for 1 or 2.
create or replace function public.wa_login_code(p_code_hash text, p_phone text, p_phone_hash text, p_wamid text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_user uuid;
  v public.wa_logins%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if exists (select 1 from public.wa_logins where code_wamid = p_wamid) then
    return jsonb_build_object('result', 'duplicate');
  end if;
  if not public.mfa_throttle_begin(p_phone_hash) then
    return jsonb_build_object('result', 'locked');
  end if;
  v_user := public.wa_login_owner(p_phone);
  if v_user is null then
    return jsonb_build_object('result', 'no_account');
  end if;
  -- One open question per account, so "1" can only mean one thing.
  select * into v from public.wa_logins
   where code_hash = p_code_hash and status = 'waiting' and expires_at > v_now and (user_id is null or user_id = v_user)
   for update;
  if v.id is null then
    return jsonb_build_object('result', 'not_active');
  end if;
  delete from public.wa_logins where user_id = v_user and status = 'asked';
  update public.wa_logins set status = 'asked', user_id = v_user, code_wamid = p_wamid where id = v.id;
  delete from public.auth_throttle where key_hash = p_phone_hash;
  return jsonb_build_object('result', 'ask', 'browser', v.browser, 'os', v.os, 'place', v.place);
end;
$$;

-- "1" or "2" from the same account's number. 'none' means nothing was waiting: the message is an ordinary one.
create or replace function public.wa_login_reply(p_phone text, p_allow boolean, p_wamid text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_user uuid;
  v public.wa_logins%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if exists (select 1 from public.wa_logins where reply_wamid = p_wamid) then
    return jsonb_build_object('result', 'duplicate');
  end if;
  v_user := public.wa_login_owner(p_phone);
  select * into v from public.wa_logins
   where user_id = v_user and status = 'asked' and expires_at > v_now
   order by created_at desc limit 1 for update;
  if v.id is null then
    return jsonb_build_object('result', 'none');
  end if;
  update public.wa_logins
     set status = case when p_allow then 'allowed' else 'blocked' end, reply_wamid = p_wamid, browser = null, os = null, place = null,
         -- Time to pick a new password, or for the page to notice.
         expires_at = v_now + case when v.purpose = 'recovery' then interval '10 minutes' else interval '2 minutes' end
   where id = v.id;
  if not p_allow then
    insert into public.auth_throttle (key_hash, failures, locked_until) values (v.source_hash, 5, v_now + interval '1 hour')
    on conflict (key_hash) do update set locked_until = v_now + interval '1 hour';
  end if;
  return jsonb_build_object('result', case when p_allow then 'allowed' else 'blocked' end, 'user_id', v_user);
end;
$$;

-- What the page sees. p_take spends an allowed attempt: once.
create or replace function public.wa_login_claim(p_attempt_hash text, p_take boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.wa_logins%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v from public.wa_logins where attempt_hash = p_attempt_hash and expires_at > timezone('utc', now()) for update;
  if v.id is null then
    return jsonb_build_object('status', 'expired');
  end if;
  if v.status <> 'allowed' then
    return jsonb_build_object('status', v.status);
  end if;
  if p_take then
    delete from public.wa_logins where id = v.id;
  end if;
  return jsonb_build_object('status', 'allowed', 'user_id', v.user_id, 'purpose', v.purpose, 'session_id', v.session_id);
end;
$$;

revoke all on function public.wa_login_start(text, text, text, uuid, uuid, text, text, text, text), public.wa_login_code(text, text, text, text),
  public.wa_login_reply(text, boolean, text), public.wa_login_claim(text, boolean) from public, anon, authenticated;
grant execute on function public.wa_login_start(text, text, text, uuid, uuid, text, text, text, text), public.wa_login_code(text, text, text, text),
  public.wa_login_reply(text, boolean, text), public.wa_login_claim(text, boolean) to service_role;

notify pgrst, 'reload schema';
