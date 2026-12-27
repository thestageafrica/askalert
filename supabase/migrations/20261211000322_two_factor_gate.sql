-- Two-factor, enforced by the database. An account with an authenticator only reads or writes once its session has
-- passed the second step: the token says aal2, or a recovery code was accepted for this very session. Without this
-- a password alone, sent straight to the platform, would still reach the data.

create table if not exists public.mfa_session_passes (
  session_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now())
);
alter table public.mfa_session_passes enable row level security;
revoke all on public.mfa_session_passes from public, anon, authenticated;

create or replace function public.second_step_passed(p_user_id uuid, p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.mfa_session_passes where user_id = p_user_id and session_id = p_session_id);
$$;
revoke all on function public.second_step_passed(uuid, uuid) from public, anon, authenticated;
grant execute on function public.second_step_passed(uuid, uuid) to service_role;

-- Whether the caller may act: passed, or has no authenticator to pass.
create or replace function public.second_step_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or public.second_step_passed(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid)
    or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status::text = 'verified'));
$$;
revoke all on function public.second_step_ok() from public, anon;
grant execute on function public.second_step_ok() to authenticated, service_role;

-- Runs before every API request. Anonymous and server calls pass through.
create or replace function public.request_second_step()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' then
    return;
  end if;
  -- The admin app must learn that a person is staff before it can ask them for the second step.
  if coalesce(current_setting('request.path', true), '') in ('/rpc/admin_list_my_roles', '/rpc/admin_accept_invitation') then
    return;
  end if;
  if not public.second_step_ok() then
    raise sqlstate 'PT403' using message = 'second_step_required';
  end if;
end;
$$;
-- The request role runs it, so anon must be able to (see tools/verify/security/anon-functions.allow).
revoke all on function public.request_second_step() from public;
grant execute on function public.request_second_step() to anon, authenticated, service_role;

do $$
declare
  t record;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute $q$alter role authenticator set pgrst.db_pre_request = 'public.request_second_step'$q$;
  end if;
  -- Storage and Realtime do not go through the request check, so their tables carry it as a policy.
  drop policy if exists second_step_required on storage.objects;
  create policy second_step_required on storage.objects as restrictive for all to authenticated
    using (public.second_step_ok()) with check (public.second_step_ok());
  for t in select schemaname, tablename from pg_publication_tables where pubname = 'supabase_realtime' loop
    execute format('drop policy if exists second_step_required on %I.%I', t.schemaname, t.tablename);
    execute format('create policy second_step_required on %I.%I as restrictive for all to authenticated using (public.second_step_ok()) with check (public.second_step_ok())', t.schemaname, t.tablename);
  end loop;
end;
$$;

-- Five wrong codes, then a quarter of an hour. Each call counts as a try before the code is looked at.
create or replace function public.mfa_throttle_begin(p_key_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.auth_throttle%rowtype;
  v_now timestamptz := timezone('utc', now());
  v_failures integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.auth_throttle (key_hash, failures) values (p_key_hash, 0) on conflict (key_hash) do nothing;
  select * into v from public.auth_throttle where key_hash = p_key_hash for update;
  if v.locked_until is not null and v.locked_until > v_now then
    return false;
  end if;
  v_failures := case when v.locked_until is not null or v.last_failure_at < v_now - interval '15 minutes' then 0 else v.failures end + 1;
  update public.auth_throttle
     set failures = v_failures, last_failure_at = v_now,
         locked_until = case when v_failures >= 5 then v_now + interval '15 minutes' end
   where key_hash = p_key_hash;
  return true;
end;
$$;

-- A WhatsApp note that two-factor changed: only to a linked chat that wrote within 24 hours and has not opted out.
-- Outside those rules nothing is queued; the email is the notice.
create or replace function public.account_two_factor_notice(p_user_id uuid, p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select i.id into v_identity from public.whatsapp_identities i
   where i.user_id = p_user_id and i.opted_out_at is null and not i.blocked and not i.unreachable
     and i.last_inbound_at > timezone('utc', now()) - interval '24 hours'
   order by i.last_inbound_at desc limit 1;
  if v_identity is null then
    return false;
  end if;
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
  values (v_identity, 'two-factor:' || gen_random_uuid()::text,
    jsonb_build_object('channel', 'whatsapp', 'kind', 'text', 'windowOverride', 'inside_24h', 'body',
      case when p_on then 'Two-factor authentication was turned on for your AskAlert account.'
           else 'Two-factor authentication was turned off for your AskAlert account.' end
      || ' If this was not you, reset your password now.'),
    'queued');
  return true;
end;
$$;

revoke all on function public.mfa_throttle_begin(text), public.account_two_factor_notice(uuid, boolean) from public, anon, authenticated;
grant execute on function public.mfa_throttle_begin(text), public.account_two_factor_notice(uuid, boolean) to service_role;

notify pgrst, 'reload config';
notify pgrst, 'reload schema';
