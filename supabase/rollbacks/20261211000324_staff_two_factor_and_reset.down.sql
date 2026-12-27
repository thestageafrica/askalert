create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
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
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid() and ur.status = 'active' and ur.role = any (p_roles)
  );
$$;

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

drop function if exists public.account_two_factor_reset_notice(uuid);
drop function if exists public.admin_mfa_reset_list();
drop function if exists public.mfa_reset_take_due(uuid);
drop function if exists public.mfa_reset_cancel(text, uuid);
drop function if exists public.mfa_reset_skip_delay(uuid, uuid);
drop function if exists public.mfa_reset_request(uuid, uuid, text, text, text);
drop function if exists public.is_super_admin_user(uuid);
drop table if exists public.mfa_reset_requests;
drop function if exists public.staff_session_ok();
notify pgrst, 'reload schema';
