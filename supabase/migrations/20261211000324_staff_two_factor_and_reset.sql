-- Staff need the second step, and a lost authenticator is reset by a super admin after a day's wait.

-- A staff role counts only in a session that passed two-factor. A staff account with none never passes, so it can
-- do nothing until it has set one up.
create or replace function public.staff_session_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or public.second_step_passed(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid));
$$;
revoke all on function public.staff_session_ok() from public, anon;
grant execute on function public.staff_session_ok() to authenticated, service_role;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.staff_session_ok() and exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly')
      and ur.status = 'active'
  );
$$;

create or replace function public.has_admin_role(p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.staff_session_ok() and exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid() and ur.status = 'active' and ur.role = any (p_roles)
  );
$$;

create table if not exists public.mfa_reset_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('staff', 'user')),
  requested_by uuid not null,
  reason text not null,
  identity_note text,
  cancel_hash text not null,
  execute_after timestamptz not null,
  skipped_by uuid,
  cancelled_at timestamptz,
  executed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);
create unique index if not exists mfa_reset_one_open on public.mfa_reset_requests (user_id) where cancelled_at is null and executed_at is null;
alter table public.mfa_reset_requests enable row level security;
revoke all on public.mfa_reset_requests from public, anon, authenticated;

-- Whether p_actor is an active super admin. The server has already checked the actor's token and second step.
create or replace function public.is_super_admin_user(p_actor uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin_super' and status = 'active');
$$;
revoke all on function public.is_super_admin_user(uuid) from public, anon, authenticated;

create or replace function public.mfa_reset_request(p_actor uuid, p_user_id uuid, p_reason text, p_identity_note text, p_cancel_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
  v_id uuid;
  v_email text;
begin
  if coalesce(auth.role(), '') <> 'service_role' or not public.is_super_admin_user(p_actor) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_actor = p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'not_yourself');
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    return jsonb_build_object('ok', false, 'reason', 'reason_needed');
  end if;
  v_kind := case when exists (select 1 from public.user_roles where user_id = p_user_id and status = 'active' and role like 'admin\_%')
                 then 'staff' else 'user' end;
  -- Someone outside the team must have been identified first.
  if v_kind = 'user' and char_length(btrim(coalesce(p_identity_note, ''))) < 10 then
    return jsonb_build_object('ok', false, 'reason', 'identity_note_needed');
  end if;
  select email into v_email from auth.users where id = p_user_id;
  if v_email is null or not exists (select 1 from auth.mfa_factors where user_id = p_user_id and status::text = 'verified') then
    return jsonb_build_object('ok', false, 'reason', 'no_two_factor');
  end if;
  if exists (select 1 from public.mfa_reset_requests where user_id = p_user_id and cancelled_at is null and executed_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'already_waiting');
  end if;
  insert into public.mfa_reset_requests (user_id, kind, requested_by, reason, identity_note, cancel_hash, execute_after)
  values (p_user_id, v_kind, p_actor, btrim(p_reason), nullif(btrim(coalesce(p_identity_note, '')), ''), p_cancel_hash,
          timezone('utc', now()) + interval '24 hours')
  returning id into v_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (p_actor::text, 'mfa_reset_requested', 'mfa_reset_requests', v_id,
          jsonb_build_object('account', p_user_id, 'kind', v_kind, 'reason', btrim(p_reason)));
  return jsonb_build_object('ok', true, 'id', v_id, 'kind', v_kind, 'email', v_email);
end;
$$;

-- Only a second super admin may skip the wait.
create or replace function public.mfa_reset_skip_delay(p_actor uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.mfa_reset_requests%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' or not public.is_super_admin_user(p_actor) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v from public.mfa_reset_requests where id = p_id and cancelled_at is null and executed_at is null for update;
  if v.id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_waiting');
  end if;
  if p_actor = v.requested_by or p_actor = v.user_id then
    return jsonb_build_object('ok', false, 'reason', 'second_admin_needed');
  end if;
  update public.mfa_reset_requests set execute_after = timezone('utc', now()), skipped_by = p_actor where id = p_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (p_actor::text, 'mfa_reset_delay_skipped', 'mfa_reset_requests', p_id, jsonb_build_object('account', v.user_id));
  return jsonb_build_object('ok', true);
end;
$$;

-- By the link in the email, or by the person while signed in and past their second step.
create or replace function public.mfa_reset_cancel(p_cancel_hash text, p_user_id uuid default null)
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
  update public.mfa_reset_requests set cancelled_at = timezone('utc', now())
   where cancelled_at is null and executed_at is null and (cancel_hash = p_cancel_hash or user_id = p_user_id)
   returning id into v_id;
  if v_id is null then
    return false;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(p_user_id::text, 'cancel_link'), 'mfa_reset_cancelled', 'mfa_reset_requests', v_id, '{}'::jsonb);
  return true;
end;
$$;

-- Claims a reset whose wait is over, once. The server then removes the authenticator.
create or replace function public.mfa_reset_take_due(p_user_id uuid)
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
  update public.mfa_reset_requests set executed_at = timezone('utc', now())
   where user_id = p_user_id and cancelled_at is null and executed_at is null and execute_after <= timezone('utc', now())
   returning id into v_id;
  if v_id is null then
    return false;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values ('system', 'mfa_reset_done', 'mfa_reset_requests', v_id, jsonb_build_object('account', p_user_id));
  return true;
end;
$$;

-- The waiting list for super admins. Reading it is recorded.
create or replace function public.admin_mfa_reset_list()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'mfa_reset_list_viewed', 'mfa_reset_requests', null, '{}'::jsonb);
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'account', r.user_id, 'kind', r.kind, 'reason', r.reason,
           'execute_after', r.execute_after, 'mine', r.requested_by = auth.uid()) order by r.created_at)
           from public.mfa_reset_requests r where r.cancelled_at is null and r.executed_at is null), '[]'::jsonb);
end;
$$;

revoke all on function public.mfa_reset_request(uuid, uuid, text, text, text), public.mfa_reset_skip_delay(uuid, uuid),
  public.mfa_reset_cancel(text, uuid), public.mfa_reset_take_due(uuid) from public, anon, authenticated;
grant execute on function public.mfa_reset_request(uuid, uuid, text, text, text), public.mfa_reset_skip_delay(uuid, uuid),
  public.mfa_reset_cancel(text, uuid), public.mfa_reset_take_due(uuid) to service_role;
revoke all on function public.admin_mfa_reset_list() from public, anon;
grant execute on function public.admin_mfa_reset_list() to authenticated;

-- Three older functions read the role table themselves: the same gate (and, for two, an active role).

create or replace function public.admin_invite_staff(
  p_email text,
  p_role text,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_caller_is_super boolean;
begin
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role = 'admin_super'
      and ur.status = 'active'
      and public.staff_session_ok()
  ) into v_caller_is_super;

  if not v_caller_is_super then
    raise exception 'Only super admins can invite staff';
  end if;

  if p_role not in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly') then
    raise exception 'Invalid admin role';
  end if;

  insert into public.admin_invitations (email, role, invited_by, note)
  values (lower(trim(p_email)), p_role, auth.uid(), coalesce(p_note, ''))
  returning id into v_id;

  perform public.admin_write_audit(
    'admin.invite',
    'admin_invitations',
    v_id::text,
    jsonb_build_object('email', lower(trim(p_email)), 'role', p_role)
  );

  return v_id;
end;
$$;

create or replace function public.set_app_setting(p_key text, p_value text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  select role into v_role
  from public.user_roles
  where user_id = auth.uid()
    and role = 'admin_super'
    and status = 'active'
    and public.staff_session_ok()
  limit 1;

  if v_role is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.app_settings (key, value)
  values (p_key, to_jsonb(p_value))
  on conflict (key) do update
    set value = excluded.value,
        updated_at = now();
end;
$$;

create or replace function public.set_whatsapp_first_contact_settings(
  p_allowance integer,
  p_texts jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select role into v_role
    from public.user_roles
   where user_id = v_uid
     and role in ('admin_super', 'admin_operations')
     and status = 'active'
     and public.staff_session_ok()
   limit 1;

  if v_role is null then
    raise exception 'forbidden_admin_only';
  end if;

  if p_allowance is null or p_allowance < 0 or p_allowance > 20 then
    raise exception 'invalid_allowance';
  end if;

  insert into public.app_settings (key, value)
  values ('whatsapp.new_user_free_requests', jsonb_build_object('allowance', p_allowance))
  on conflict (key) do update set value = excluded.value;

  if p_texts is not null and jsonb_typeof(p_texts) = 'object' then
    insert into public.app_settings (key, value)
    values ('whatsapp.first_contact_texts', p_texts)
    on conflict (key) do update set value = public.app_settings.value || excluded.value;
  end if;

  if to_regclass('public.audit_log') is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (
      v_uid::text,
      'whatsapp_first_contact_settings_updated',
      'app_settings',
      null,
      jsonb_build_object('allowance', p_allowance, 'texts_updated', p_texts is not null)
    );
  end if;

  return public.get_whatsapp_first_contact_settings();
end;
$$;

notify pgrst, 'reload schema';

-- The WhatsApp note that a reset is waiting, under the same rules as the other two-factor note.
create or replace function public.account_two_factor_reset_notice(p_user_id uuid)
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
  values (v_identity, 'two-factor-reset:' || gen_random_uuid()::text,
    jsonb_build_object('channel', 'whatsapp', 'kind', 'text', 'windowOverride', 'inside_24h', 'body',
      'A reset of two-factor authentication on your AskAlert account is waiting. It takes effect in 24 hours or more. If you did not ask for it, use the cancel link in your email.'),
    'queued');
  return true;
end;
$$;
revoke all on function public.account_two_factor_reset_notice(uuid) from public, anon, authenticated;
grant execute on function public.account_two_factor_reset_notice(uuid) to service_role;
