-- Staff are invited in one step: a one-time link, valid for a set number of hours, and the role is given only to
-- the invited, confirmed email. Only the admin-staff edge function (service role) can create, change or accept an
-- invitation; no browser role can read or write the table. The function checks the caller's two-factor before it
-- calls anything here, and each function here checks the actor is an active super admin again.

alter table public.admin_invitations
  add column if not exists token_hash text,
  add column if not exists expires_at timestamptz;
alter table public.admin_invitations drop constraint if exists admin_invitations_status_check;
alter table public.admin_invitations add constraint admin_invitations_status_check
  check (status in ('pending', 'accepted', 'revoked', 'expired', 'invalid'));
create unique index if not exists admin_invitations_token_idx on public.admin_invitations (token_hash) where token_hash is not null;

-- Any admin, read-only included, could write this table and so invite their own second address as super admin.
drop policy if exists admin_invitations_admin_all on public.admin_invitations;
revoke all on table public.admin_invitations from public, anon, authenticated;
grant select, insert, update, delete on table public.admin_invitations to service_role;
drop policy if exists admin_invitations_service on public.admin_invitations;
create policy admin_invitations_service on public.admin_invitations for all to service_role using (true) with check (true);

-- One row for each email sent, so the hourly limit counts resends too.
create table if not exists public.admin_invitation_sends (
  id bigint generated always as identity primary key,
  inviter uuid not null,
  sent_at timestamptz not null default timezone('utc', now())
);
alter table public.admin_invitation_sends enable row level security;
revoke all on table public.admin_invitation_sends from public, anon, authenticated;
grant select, insert, delete on table public.admin_invitation_sends to service_role;
drop policy if exists admin_invitation_sends_service on public.admin_invitation_sends;
create policy admin_invitation_sends_service on public.admin_invitation_sends for all to service_role using (true) with check (true);

insert into public.app_settings (key, value) values ('staff_invite_hours', '48'::jsonb) on conflict (key) do nothing;

drop function if exists public.admin_invite_staff(text, text, text);
drop function if exists public.admin_accept_invitation();

-- Null when the address can be used; otherwise 'malformed', 'trailing_dot' or 'typo'.
create or replace function public.staff_email_problem(p_email text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v text := lower(trim(coalesce(p_email, '')));
begin
  -- Migrations run with no request role; every request through the API has one.
  if coalesce(auth.role(), '') not in ('service_role', '') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v ~ '\.$' then return 'trailing_dot'; end if;
  if length(v) > 254 or v !~ '^[a-z0-9_%+''-]+(\.[a-z0-9_%+''-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' then return 'malformed'; end if;
  if v ~ '\.(con|cmo|ocm|comm|coom|conm|comn|vom|xom|cim|cpm)$' then return 'typo'; end if;
  return null;
end;
$$;

create or replace function public.staff_mask_email(p_email text)
returns text
language plpgsql
immutable
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return left(p_email, 1) || '***@' || split_part(p_email, '@', 2);
end;
$$;

create or replace function public.staff_actor_check(p_actor uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin_super' and status = 'active')
     or exists (select 1 from public.account_freezes where user_id = p_actor) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.staff_audit(p_actor uuid, p_action text, p_table text, p_record uuid, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce((select email from auth.users where id = p_actor), p_actor::text), p_action, p_table, p_record, p_payload);
end;
$$;

create or replace function public.staff_invite_lifetime()
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select value #>> '{}' into v from public.app_settings where key = 'staff_invite_hours';
  if v is null or v !~ '^[0-9]{1,3}$' then return 48; end if;
  return least(greatest(v::integer, 1), 168);
end;
$$;

create or replace function public.staff_user_id(p_email text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return (select id from auth.users where lower(email) = lower(trim(p_email)) limit 1);
end;
$$;

create or replace function public.staff_invitation_create(p_actor uuid, p_email text, p_role text, p_note text, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_problem text;
  v_hours integer;
  v_id uuid;
begin
  perform public.staff_actor_check(p_actor);
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  v_problem := public.staff_email_problem(v_email);
  if v_problem is not null then return jsonb_build_object('ok', false, 'reason', v_problem); end if;
  if p_role not in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly') then
    return jsonb_build_object('ok', false, 'reason', 'bad_role');
  end if;
  update public.admin_invitations set status = 'expired', token_hash = null where status = 'pending' and expires_at <= now();
  if exists (select 1 from public.admin_invitations where status = 'pending' and lower(email) = v_email) then
    return jsonb_build_object('ok', false, 'reason', 'already_open');
  end if;
  if exists (select 1 from public.user_roles r join auth.users u on u.id = r.user_id where lower(u.email) = v_email and r.role like 'admin\_%') then
    return jsonb_build_object('ok', false, 'reason', 'already_staff');
  end if;
  if (select count(*) from public.admin_invitations where status = 'pending') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'too_many_open');
  end if;
  if (select count(*) from public.admin_invitation_sends where inviter = p_actor and sent_at > timezone('utc', now()) - interval '1 hour') >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  v_hours := public.staff_invite_lifetime();
  insert into public.admin_invitations (email, role, invited_by, note, token_hash, expires_at)
  values (v_email, p_role, p_actor, left(coalesce(p_note, ''), 500), p_token_hash, now() + make_interval(hours => v_hours))
  returning id into v_id;
  insert into public.admin_invitation_sends (inviter) values (p_actor);
  perform public.staff_audit(p_actor, 'staff.invite', 'admin_invitations', v_id,
    jsonb_build_object('email', public.staff_mask_email(v_email), 'role', p_role));
  return jsonb_build_object('ok', true, 'id', v_id, 'email', v_email, 'hours', v_hours);
end;
$$;

-- A new link replaces the old one. Works for an open or an expired invitation.
create or replace function public.staff_invitation_resend(p_actor uuid, p_id uuid, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.admin_invitations%rowtype;
  v_hours integer;
begin
  perform public.staff_actor_check(p_actor);
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  update public.admin_invitations set status = 'expired', token_hash = null where status = 'pending' and expires_at <= now();
  select * into v from public.admin_invitations where id = p_id for update;
  if v.id is null or v.status not in ('pending', 'expired') or public.staff_email_problem(v.email) is not null then
    return jsonb_build_object('ok', false, 'reason', 'not_open');
  end if;
  if v.status = 'expired' then
    if exists (select 1 from public.admin_invitations where status = 'pending' and lower(email) = lower(v.email)) then
      return jsonb_build_object('ok', false, 'reason', 'already_open');
    end if;
    if (select count(*) from public.admin_invitations where status = 'pending') >= 10 then
      return jsonb_build_object('ok', false, 'reason', 'too_many_open');
    end if;
  end if;
  if (select count(*) from public.admin_invitation_sends where inviter = p_actor and sent_at > timezone('utc', now()) - interval '1 hour') >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  v_hours := public.staff_invite_lifetime();
  update public.admin_invitations
     set status = 'pending', token_hash = p_token_hash, expires_at = now() + make_interval(hours => v_hours), invited_by = p_actor
   where id = p_id;
  insert into public.admin_invitation_sends (inviter) values (p_actor);
  perform public.staff_audit(p_actor, 'staff.invite_resent', 'admin_invitations', p_id,
    jsonb_build_object('email', public.staff_mask_email(v.email), 'role', v.role));
  return jsonb_build_object('ok', true, 'id', p_id, 'email', lower(v.email), 'hours', v_hours);
end;
$$;

create or replace function public.staff_invitation_revoke(p_actor uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.admin_invitations%rowtype;
begin
  perform public.staff_actor_check(p_actor);
  update public.admin_invitations set status = 'revoked', token_hash = null
   where id = p_id and status in ('pending', 'expired') returning * into v;
  if v.id is null then return jsonb_build_object('ok', false, 'reason', 'not_open'); end if;
  perform public.staff_audit(p_actor, 'staff.invite_revoked', 'admin_invitations', p_id,
    jsonb_build_object('email', public.staff_mask_email(v.email), 'role', v.role));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.staff_invitations(p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.staff_actor_check(p_actor);
  return jsonb_build_object(
    'hours', public.staff_invite_lifetime(),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id, 'email', i.email, 'role', i.role, 'note', i.note,
               'status', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
               'created_at', i.created_at, 'expires_at', i.expires_at, 'accepted_at', i.accepted_at)
             order by i.created_at desc)
        from (select * from public.admin_invitations order by created_at desc limit 100) i), '[]'::jsonb));
end;
$$;

-- The open invitation behind a link, and whether its account already has a password of its own to prove.
create or replace function public.staff_invitation_peek(p_token_hash text)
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
  return (
    select jsonb_build_object('email', lower(i.email), 'user_id', u.id,
             'existing', u.email_confirmed_at is not null and coalesce(u.encrypted_password, '') <> '')
      from public.admin_invitations i join auth.users u on lower(u.email) = lower(i.email)
     where i.token_hash = p_token_hash and i.status = 'pending' and i.expires_at > now()
       and public.staff_email_problem(i.email) is null
     limit 1);
end;
$$;

-- An account that never confirmed the address may have been set up by someone else: end whatever it has open.
create or replace function public.staff_invitation_claim(p_token_hash text)
returns void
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
  v_user := (public.staff_invitation_peek(p_token_hash) ->> 'user_id')::uuid;
  if v_user is not null then perform public.account_revoke_access(v_user); end if;
end;
$$;

-- Called for the account that has just signed in. Gives the role once, to the invited and confirmed email only.
create or replace function public.staff_invitation_accept(p_user_id uuid, p_token_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.admin_invitations%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  select * into v from public.admin_invitations
   where token_hash = p_token_hash and status = 'pending' and expires_at > now() for update;
  if v.id is null or public.staff_email_problem(v.email) is not null
     or not exists (select 1 from auth.users u
                     where u.id = p_user_id and u.email_confirmed_at is not null and lower(u.email) = lower(v.email)) then
    return false;
  end if;
  delete from public.user_roles where user_id = p_user_id and role like 'admin\_%' and role <> v.role;
  insert into public.user_roles (user_id, role, status) values (p_user_id, v.role, 'active')
  on conflict (user_id, role) do update set status = 'active', updated_at = timezone('utc', now());
  update public.admin_invitations set status = 'accepted', accepted_at = now(), token_hash = null where id = v.id;
  perform public.staff_audit(p_user_id, 'staff.invite_accepted', 'admin_invitations', v.id,
    jsonb_build_object('email', public.staff_mask_email(v.email), 'role', v.role));
  return true;
end;
$$;

revoke all on function public.staff_email_problem(text), public.staff_mask_email(text), public.staff_actor_check(uuid),
  public.staff_audit(uuid, text, text, uuid, jsonb), public.staff_invite_lifetime(), public.staff_user_id(text),
  public.staff_invitation_create(uuid, text, text, text, text), public.staff_invitation_resend(uuid, uuid, text),
  public.staff_invitation_revoke(uuid, uuid), public.staff_invitations(uuid), public.staff_invitation_peek(text),
  public.staff_invitation_claim(text), public.staff_invitation_accept(uuid, text)
  from public, anon, authenticated;
grant execute on function public.staff_email_problem(text), public.staff_mask_email(text), public.staff_actor_check(uuid),
  public.staff_audit(uuid, text, text, uuid, jsonb), public.staff_invite_lifetime(), public.staff_user_id(text),
  public.staff_invitation_create(uuid, text, text, text, text), public.staff_invitation_resend(uuid, uuid, text),
  public.staff_invitation_revoke(uuid, uuid), public.staff_invitations(uuid), public.staff_invitation_peek(text),
  public.staff_invitation_claim(text), public.staff_invitation_accept(uuid, text)
  to service_role;

-- An invitation saved with a malformed address can never be accepted.
update public.admin_invitations set status = 'invalid', token_hash = null
 where status = 'pending' and public.staff_email_problem(email) is not null;

notify pgrst, 'reload schema';
